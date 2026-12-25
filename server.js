require("dotenv").config();

const crypto = require("crypto");
const dns = require("dns");
const path = require("path");
const express = require("express");
const mongoose = require("mongoose");

const {
    TaskMember,
    TaskSelection,
    FormState,
    WarningLog,
    LeaveSession,
    BotConfig,
    AuditLog,
    MessageLog,
    RulesAcceptance,
    LockedVoiceChannel,
    CraftingItem,
    LaundryConfig,
    LaundryRequest
} = require("./models");

const discord = require("./discordBridge");

dns.setServers(["1.1.1.1", "8.8.8.8"]);

const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const OTP_TTL_MS = 5 * 60 * 1000;
const WHITELISTED_USER_IDS = (process.env.WHITELISTED_USER_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const RANK_LABELS = {
    owner: "👑 Owner (كل الصلاحيات + ريست)",
    co_owner: "🛡️ Co-Owner (كل الصلاحيات ما عدا الريست)",
    leave_manager: "🏖️ مسئول الإجازات",
    supervisor: "⭐ مشرف عام",
    laundry_manager: "🧼 مسئول غسيل",
    writer: "✍️ كتابة فقط بالبوت"
};

const activeTokens = new Map();
const pendingOtps = new Map();

function hasAnyRole(memberRoles = [], targetRoles = []) {
    return Boolean(targetRoles?.length && memberRoles?.length && targetRoles.some((r) => memberRoles.includes(r)));
}

function computeUserPermissions(userId, memberRoles = [], config = null) {
    const envWhitelisted = Boolean(userId && WHITELISTED_USER_IDS.includes(userId));
    const assigned = Array.isArray(config?.userRanks)
        ? config.userRanks.find((r) => r.userId === userId)
        : null;
    const manualRank = assigned?.rank || null;

    const isOwner = envWhitelisted || manualRank === "owner";
    const isCoOwner = manualRank === "co_owner";
    const isWarnManager = manualRank === "supervisor" || hasAnyRole(memberRoles, config?.warnManagerRoles);
    const isMoneyCollector = hasAnyRole(memberRoles, config?.moneyCollectorRoles);
    const isLeaveManager = manualRank === "leave_manager" || hasAnyRole(memberRoles, config?.leaveManagerRoles);
    const isLaundryManager = manualRank === "laundry_manager";
    const isWriterOnly = manualRank === "writer";

    const hasSupervisorPerms = isOwner || isCoOwner || isWarnManager || isMoneyCollector;
    const hasLeavePerms = isOwner || isCoOwner || isLeaveManager;
    const hasLaundryPerms = isOwner || isCoOwner || isLaundryManager;
    const canSend = hasSupervisorPerms || hasLeavePerms || isWriterOnly;

    const rank = isOwner
        ? "owner"
        : isCoOwner
          ? "co_owner"
          : isLeaveManager
            ? "leave_manager"
            : hasSupervisorPerms
              ? "supervisor"
              : isLaundryManager
                ? "laundry_manager"
                : isWriterOnly
                  ? "writer"
                  : null;

    return {
        rank,
        rankLabel: rank ? RANK_LABELS[rank] : "بدون صلاحية",
        isWhitelisted: isOwner,
        isEnvWhitelisted: envWhitelisted,
        isCoOwner,
        canOpenAdmin: canSend || hasLaundryPerms,
        canManageWarns: hasSupervisorPerms,
        canManageLeaves: hasLeavePerms,
        canManageLaundry: hasLaundryPerms,
        canSendMessages: canSend,
        canManageMemberRoles: hasSupervisorPerms,
        canManageVoices: hasSupervisorPerms,
        canDeleteOrReset: isOwner || isCoOwner,
        canFullReset: isOwner,
        canConfigureRoles: isOwner,
        isSelfRoleBlocked: Boolean(userId && Array.isArray(config?.noSelfRoleUserIds) && config.noSelfRoleUserIds.includes(userId))
    };
}

function getSigningSecret() {
    return (
        process.env.SESSION_SECRET ||
        process.env.DISCORD_CLIENT_SECRET ||
        process.env.TOKEN ||
        "elfaklhany_web_secret"
    );
}

function createSessionToken(user) {
    const payload = Buffer.from(
        JSON.stringify({ ...user, exp: Date.now() + SESSION_TTL_MS }),
        "utf8"
    ).toString("base64url");
    const sig = crypto
        .createHmac("sha256", getSigningSecret())
        .update(payload)
        .digest("base64url");
    return `${payload}.${sig}`;
}

function getSession(token) {
    if (!token || typeof token !== "string") return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expectedSig = crypto
        .createHmac("sha256", getSigningSecret())
        .update(payload)
        .digest("base64url");

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return null;
    }

    try {
        const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        if (!data?.userId || !data.exp || Date.now() > data.exp) {
            return null;
        }
        return data;
    } catch {
        return null;
    }
}

function requireAuth(req, res, next) {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
    const session = getSession(token);
    if (!session) {
        return res.status(401).json({ error: "غير مصرح — برجاء تسجيل الدخول أولاً." });
    }
    req.auth = session;
    return next();
}

function requirePerm(permKey) {
    return (req, res, next) => {
        if (!req.auth?.perms?.[permKey]) {
            return res.status(403).json({ error: "❌ ليس لديك صلاحية تنفيذ هذا الإجراء." });
        }
        return next();
    };
}

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "10mb" }));
app.use(express.static(path.join(__dirname, "public")));

let dbConnectPromise = null;
async function ensureDbConnected() {
    if (mongoose.connection.readyState === 1) return;
    if (!process.env.MONGO_URI) {
        throw new Error("MONGO_URI is not configured in environment variables.");
    }
    if (!dbConnectPromise) {
        dbConnectPromise = mongoose.connect(process.env.MONGO_URI).catch((err) => {
            dbConnectPromise = null;
            throw err;
        });
    }
    await dbConnectPromise;
}

app.use("/api", async (req, res, next) => {
    if (req.path === "/health") {
        await ensureDbConnected().catch(() => null);
        return next();
    }
    try {
        await ensureDbConnected();
        return next();
    } catch (err) {
        return res.status(500).json({ error: `Database connection error: ${err.message}` });
    }
});

function getDiscordClientId() {
    const direct = (process.env.DISCORD_CLIENT_ID || process.env.CLIENT_ID || "").trim();
    if (direct) return direct;
    const tokenPart = (process.env.TOKEN || "").split(".")[0];
    if (!tokenPart) return "";
    try {
        const decoded = Buffer.from(tokenPart, "base64").toString("utf8");
        return /^\d{17,20}$/.test(decoded) ? decoded : "";
    } catch {
        return "";
    }
}

function getOAuthRedirectUri(req) {
    const custom = (process.env.DISCORD_REDIRECT_URI || "").trim();
    if (custom) return custom;
    const proto = (req.headers["x-forwarded-proto"] || req.protocol || "http").split(",")[0].trim();
    return `${proto}://${req.get("host")}/api/auth/discord/callback`;
}

app.get("/api/auth/discord/status", (req, res) => {
    const clientId = getDiscordClientId();
    const clientSecret = (process.env.DISCORD_CLIENT_SECRET || "").trim();
    return res.json({
        configured: Boolean(clientId && clientSecret),
        hasClientId: Boolean(clientId),
        hasClientSecret: Boolean(clientSecret),
        redirectUri: getOAuthRedirectUri(req)
    });
});

app.get("/api/auth/discord", (req, res) => {
    const clientId = getDiscordClientId();
    const clientSecret = (process.env.DISCORD_CLIENT_SECRET || "").trim();
    if (!clientId || !clientSecret) {
        return res.redirect(
            `/?auth_error=${encodeURIComponent("❌ لم يتم ضبط DISCORD_CLIENT_SECRET في ملف .env بعد. أضفه من Discord Developer Portal -> OAuth2.")}`
        );
    }

    const redirectUri = getOAuthRedirectUri(req);
    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "identify"
    });
    return res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
});

app.get("/api/auth/discord/callback", async (req, res) => {
    try {
        const code = String(req.query?.code || "").trim();
        if (!code) {
            return res.redirect(`/?auth_error=${encodeURIComponent("❌ تم إلغاء تسجيل الدخول عبر ديسكورد.")}`);
        }

        const clientId = getDiscordClientId();
        const clientSecret = (process.env.DISCORD_CLIENT_SECRET || "").trim();
        if (!clientId || !clientSecret) {
            return res.redirect(`/?auth_error=${encodeURIComponent("❌ إعدادات Discord OAuth2 غير مكتملة في السيرفر.")}`);
        }

        const redirectUri = getOAuthRedirectUri(req);
        const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                grant_type: "authorization_code",
                code,
                redirect_uri: redirectUri
            })
        });

        const tokenData = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !tokenData.access_token) {
            const msg = tokenData.error_description || tokenData.error || "فشل التحقق من كود Discord OAuth2 (تأكد من تطابق Redirect URI و Client Secret).";
            return res.redirect(`/?auth_error=${encodeURIComponent(`❌ ${msg}`)}`);
        }

        const userRes = await fetch("https://discord.com/api/users/@me", {
            headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        const discordUser = await userRes.json().catch(() => null);
        if (!userRes.ok || !discordUser?.id) {
            return res.redirect(`/?auth_error=${encodeURIComponent("❌ تعذر جلب بيانات حساب ديسكورد.")}`);
        }

        const userId = discordUser.id;
        const [member, config] = await Promise.all([
            discord.fetchGuildMember(userId),
            BotConfig.findOne({ key: "main" }).lean()
        ]);

        const perms = computeUserPermissions(userId, member?.roles || [], config);
        if (!member && !perms.isEnvWhitelisted && !perms.rank) {
            return res.redirect(`/?auth_error=${encodeURIComponent("❌ حسابك غير موجود في السيرفر وليس لديك صلاحية.")}`);
        }
        if (!perms.canOpenAdmin) {
            return res.redirect(`/?auth_error=${encodeURIComponent("❌ ليس لديك رول أو رتبة إدارية تسمح بالدخول للوحة.")}`);
        }

        const displayName = member?.nick || discordUser.global_name || discordUser.username || userId;
        const avatarUrl = discordUser.avatar
            ? `https://cdn.discordapp.com/avatars/${userId}/${discordUser.avatar}.png?size=128`
            : "https://cdn.discordapp.com/embed/avatars/0.png";

        const sessionToken = createSessionToken({ userId, displayName, avatarUrl, perms });
        return res.redirect(`/?oauth_token=${encodeURIComponent(sessionToken)}`);
    } catch (err) {
        return res.redirect(`/?auth_error=${encodeURIComponent(`❌ ${err.message}`)}`);
    }
});

// تسجيل الدخول بالـ User ID وكود تحقق في خاص الديسكورد حسب الرولات والرتبة اليدوية (خيار بديل)
app.post("/api/auth/request-code", async (req, res) => {
    try {
        const userId = String(req.body?.userId || "").trim();
        if (!/^\d{17,20}$/.test(userId)) {
            return res.status(400).json({ error: "برجاء إدخال Discord User ID صحيح." });
        }

        const [member, config] = await Promise.all([
            discord.fetchGuildMember(userId),
            BotConfig.findOne({ key: "main" }).lean()
        ]);

        const perms = computeUserPermissions(userId, member?.roles || [], config);
        if (!member && !perms.isEnvWhitelisted && !perms.rank) {
            return res.status(403).json({ error: "❌ هذا الحساب غير موجود في السيرفر وليس لديه صلاحية." });
        }
        if (!perms.canOpenAdmin) {
            return res.status(403).json({ error: "❌ ليس لديك رول أو رتبة إدارية تسمح بالدخول للوحة." });
        }

        const code = String(Math.floor(100000 + Math.random() * 900000));
        const displayName = member?.nick || member?.user?.global_name || member?.user?.username || userId;
        const avatarHash = member?.avatar || member?.user?.avatar;
        const avatarUrl = member?.user?.avatar
            ? `https://cdn.discordapp.com/avatars/${userId}/${member.user.avatar}.png?size=128`
            : "https://cdn.discordapp.com/embed/avatars/0.png";

        pendingOtps.set(userId, {
            code,
            expiresAt: Date.now() + OTP_TTL_MS,
            userMeta: { userId, displayName, avatarUrl: avatarHash ? avatarUrl : "https://cdn.discordapp.com/embed/avatars/0.png" }
        });

        const dmRes = await discord.sendDirectMessage(
            userId,
            `## 🔐 كود الدخول للوحة تحكم Elfaklhany\n\nكود التحقق الخاص بك هو: **${code}**\nصالح لمدة **5 دقائق**. لا تشارك هذا الكود مع أي شخص.`
        );

        if (!dmRes.delivered) {
            return res.status(400).json({ error: "❌ تعذر إرسال الكود على الخاص. افتح الرسايل الخاصة (DM) في السيرفر وحاول مجددًا." });
        }

        return res.json({
            ok: true,
            displayName,
            avatarUrl: avatarHash ? avatarUrl : "https://cdn.discordapp.com/embed/avatars/0.png",
            rankLabel: perms.rankLabel
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/auth/verify-code", async (req, res) => {
    try {
        const userId = String(req.body?.userId || "").trim();
        const code = String(req.body?.code || "").trim();
        const entry = pendingOtps.get(userId);

        if (!entry || Date.now() > entry.expiresAt) {
            pendingOtps.delete(userId);
            return res.status(401).json({ error: "❌ انتهت صلاحية الكود، اطلب كودًا جديدًا." });
        }
        if (entry.code !== code) {
            return res.status(401).json({ error: "❌ كود التحقق غير صحيح." });
        }

        pendingOtps.delete(userId);

        const [member, config] = await Promise.all([
            discord.fetchGuildMember(userId),
            BotConfig.findOne({ key: "main" }).lean()
        ]);
        const perms = computeUserPermissions(userId, member?.roles || [], config);
        if (!perms.canOpenAdmin) {
            return res.status(403).json({ error: "❌ تم سحب صلاحياتك من السيرفر." });
        }

        const user = { ...entry.userMeta, perms };
        const token = createSessionToken(user);
        return res.json({ token, user });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.get("/api/auth/me", requireAuth, async (req, res) => {
    try {
        const [member, config] = await Promise.all([
            discord.fetchGuildMember(req.auth.userId),
            BotConfig.findOne({ key: "main" }).lean()
        ]);
        const perms = computeUserPermissions(req.auth.userId, member?.roles || [], config);
        if (!perms.canOpenAdmin) {
            return res.status(403).json({ error: "❌ تم سحب صلاحياتك." });
        }
        req.auth.perms = perms;
        return res.json({
            user: {
                userId: req.auth.userId,
                displayName: req.auth.displayName,
                avatarUrl: req.auth.avatarUrl,
                perms
            }
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/logout", (req, res) => {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : null;
    if (token) activeTokens.delete(token);
    return res.json({ ok: true });
});

app.get("/api/health", (req, res) => {
    return res.json({
        ok: true,
        dbState: mongoose.connection.readyState === 1 ? "connected" : "disconnected"
    });
});

// =====================================================
// نظرة عامة + بيانات ديسكورد (رومات، رولات، أعضاء)
// =====================================================

app.get("/api/overview", requireAuth, async (req, res) => {
    try {
        const [
            totalMembers,
            warnedMembers,
            underInvestigation,
            activeLeaves,
            pendingLeaves,
            lockedVoices,
            rulesAccepted,
            config,
            selection,
            radioInfo
        ] = await Promise.all([
            TaskMember.countDocuments({}),
            TaskMember.countDocuments({ warnLevel: { $gt: 0, $lt: 3 } }),
            TaskMember.countDocuments({ warnLevel: { $gte: 3 } }),
            LeaveSession.countDocuments({ status: "active" }),
            LeaveSession.countDocuments({ status: "pending" }),
            LockedVoiceChannel.countDocuments({}),
            RulesAcceptance.countDocuments({}),
            BotConfig.findOne({ key: "main" }).lean(),
            TaskSelection.findOne({ key: "active_selection" }).lean(),
            FormState.findOne({ key: "radio_info_message" }).lean()
        ]);

        return res.json({
            totalMembers,
            warnedMembers,
            underInvestigation,
            activeLeaves,
            pendingLeaves,
            lockedVoices,
            rulesAccepted,
            selectedCount: selection?.userIds?.length || 0,
            hasActiveRadio: Boolean(radioInfo?.messageId),
            botStatus: config?.botPresenceStatus || "online"
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.get("/api/discord/meta", requireAuth, async (req, res) => {
    try {
        const [channels, roles, guildMembers] = await Promise.all([
            discord.fetchGuildChannels().catch(() => []),
            discord.fetchGuildRoles().catch(() => []),
            discord.fetchGuildMembers().catch(() => [])
        ]);

        const fakhanyRoles = discord.getFakhanyRoleIds();
        const members = guildMembers.map((m) => {
            const avatarHash = m.avatar || m.user?.avatar;
            const avatarUrl = m.user?.avatar
                ? `https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=64`
                : `https://cdn.discordapp.com/embed/avatars/0.png`;
            const hasFakhany = fakhanyRoles.length
                ? fakhanyRoles.some((r) => (m.roles || []).includes(r))
                : true;
            return {
                userId: m.user.id,
                username: m.user.username,
                displayName: m.nick || m.user.global_name || m.user.username,
                avatarUrl: avatarHash ? avatarUrl : `https://cdn.discordapp.com/embed/avatars/0.png`,
                roles: m.roles || [],
                hasFakhany
            };
        });

        return res.json({ channels, roles, members });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// =====================================================
// نظام التاسكات والورنات (متطابق مع الديسكورد)
// =====================================================

app.get("/api/members", requireAuth, async (req, res) => {
    try {
        const [members, selection] = await Promise.all([
            TaskMember.find({}).sort({ warnLevel: -1, username: 1 }).lean(),
            TaskSelection.findOne({ key: "active_selection" }).lean()
        ]);
        return res.json({
            members,
            selectedIds: selection?.userIds || [],
            selectionUpdatedAt: selection?.lastUpdatedAt || null
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/tasks/add", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const userIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
        if (!userIds.length) return res.status(400).json({ error: "اختر عضوًا واحدًا على الأقل." });

        const fakhanyRoles = discord.getFakhanyRoleIds();
        const warnRoleIds = discord.getWarnRoleIds();
        const added = [];
        const rejected = [];

        for (const uid of userIds) {
            const gm = await discord.fetchGuildMember(uid);
            if (!gm || gm.user?.bot) continue;

            const mRoles = gm.roles || [];
            if (fakhanyRoles.length && !fakhanyRoles.some((r) => mRoles.includes(r))) {
                rejected.push(gm.user.username);
                continue;
            }

            let warnLvl = 0;
            for (let i = warnRoleIds.length - 1; i >= 0; i--) {
                if (warnRoleIds[i] && mRoles.includes(warnRoleIds[i])) {
                    warnLvl = i + 1;
                    break;
                }
            }

            const exists = await TaskMember.findOne({ userId: uid });
            if (!exists) {
                await TaskMember.create({
                    userId: uid,
                    username: gm.user.username,
                    warnLevel: warnLvl,
                    addedBy: "web_dashboard"
                });
                added.push(uid);
            }
        }

        if (added.length) {
            await discord.refreshTaskFormsInDiscord().catch(() => null);
            await discord.sendLog(
                "➕ إضافة أعضاء للفورم (الويب)",
                `تم إضافة ${added.map((u) => `<@${u}>`).join("، ")} إلى فورم التاسكات.`
            );
        }

        return res.json({ addedCount: added.length, rejected });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/tasks/select", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const userIds = [...new Set(Array.isArray(req.body?.userIds) ? req.body.userIds : [])];
        await TaskSelection.findOneAndUpdate(
            { key: "active_selection" },
            {
                key: "active_selection",
                userIds,
                lastUpdatedBy: "web_dashboard",
                lastUpdatedAt: userIds.length ? new Date() : null
            },
            { upsert: true }
        );
        await discord.refreshTaskFormsInDiscord().catch(() => null);
        return res.json({ selectedIds: userIds });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/tasks/alert", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const { userIds, reason } = req.body || {};
        if (!Array.isArray(userIds) || !userIds.length) {
            return res.status(400).json({ error: "حدد عضوًا واحدًا على الأقل." });
        }
        const cleanReason = String(reason || "").trim();
        if (!cleanReason) return res.status(400).json({ error: "السبب إلزامي." });

        const warnChannelId = (process.env.WARN_CHANNEL_ID || "").trim();
        const mentions = userIds.map((u) => `<@${u}>`).join(" ");

        if (warnChannelId) {
            await discord.sendChannelMessage(
                warnChannelId,
                `👥 **المعنيين:** ${mentions}\n📝 **السبب:** ${cleanReason}\n👮 **الجهة:** إدارة Elfaklhany Gang`,
                { title: "🔔 تحذير شفوي", style: "embed" }
            ).catch(() => null);
        }

        for (const uid of userIds) {
            const doc = await TaskMember.findOne({ userId: uid }).lean();
            await discord.sendDirectMessage(
                uid,
                `## 🔔 تحذير شفوي\n\n📝 **السبب:** ${cleanReason}\n\n👮 **الجهة:** إدارة Elfaklhany Gang`
            );
            await WarningLog.create({
                userId: uid,
                username: doc?.username || uid,
                type: "alert",
                warnLevel: doc?.warnLevel || 0,
                reason: cleanReason,
                sentBy: "web_dashboard",
                sentByUsername: "Web Dashboard"
            });
        }

        await TaskSelection.updateOne({ key: "active_selection" }, { $set: { userIds: [], lastUpdatedBy: null, lastUpdatedAt: null } });
        await discord.refreshTaskFormsInDiscord().catch(() => null);
        await discord.sendLog("🔔 تحذير شفوي (الويب)", `تم إرسال تحذير شفوي إلى: ${mentions}\n📝 السبب: ${cleanReason}`, "alert");

        return res.json({ ok: true, count: userIds.length });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/tasks/warn", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const { userIds, reason } = req.body || {};
        if (!Array.isArray(userIds) || !userIds.length) {
            return res.status(400).json({ error: "حدد عضوًا واحدًا على الأقل." });
        }
        const cleanReason = String(reason || "").trim();
        if (!cleanReason) return res.status(400).json({ error: "السبب إلزامي." });

        const summaryLines = [];
        for (const uid of userIds) {
            const doc = await TaskMember.findOne({ userId: uid });
            if (!doc) continue;

            const newLevel = Math.min(3, Number(doc.warnLevel || 0) + 1);
            doc.warnLevel = newLevel;
            doc.lastWarnReason = cleanReason;
            doc.lastWarnAt = new Date();
            await doc.save();

            await discord.applyWarnRole(uid, newLevel);

            const isInv = newLevel >= 3;
            summaryLines.push(`• <@${uid}> ➔ ${isInv ? `🔴 **ورن 3/3 — تحت التحقيق**` : `⚠️ **ورن ${newLevel}/3**`}`);

            await discord.sendDirectMessage(
                uid,
                `## ⚠️ تم تسليمك ورن (${newLevel}/3)\n\n📝 **السبب:** ${cleanReason}\n` +
                (isInv ? "🔴 **تنبيه:** وصلت للحد الأقصى (3 ورنات) وأصبحت الآن **تحت التحقيق**.\n" : "") +
                "\n👮 **الجهة:** إدارة Elfaklhany Gang"
            );

            await WarningLog.create({
                userId: uid,
                username: doc.username,
                type: "warn",
                warnLevel: newLevel,
                reason: cleanReason,
                sentBy: "web_dashboard",
                sentByUsername: "Web Dashboard"
            });
        }

        const warnChannelId = (process.env.WARN_CHANNEL_ID || "").trim();
        const mentions = userIds.map((u) => `<@${u}>`).join(" ");
        if (warnChannelId && summaryLines.length) {
            await discord.sendChannelMessage(
                warnChannelId,
                `${summaryLines.join("\n")}\n\n📝 **السبب:** ${cleanReason}\n👮 **الجهة:** إدارة Elfaklhany Gang`,
                { title: "⚠️ تسليم ورن رسمي", mention: mentions, style: "embed" }
            ).catch(() => null);
        }

        await TaskSelection.updateOne({ key: "active_selection" }, { $set: { userIds: [], lastUpdatedBy: null, lastUpdatedAt: null } });
        await discord.refreshTaskFormsInDiscord().catch(() => null);
        await discord.sendLog("⚠️ إعطاء ورن (الويب)", `تم إعطاء ورن إلى: ${mentions}\n📝 السبب: ${cleanReason}`, "warn");

        return res.json({ ok: true, count: summaryLines.length });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/tasks/clear-warns", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const userIds = Array.isArray(req.body?.userIds) ? req.body.userIds : null;
        const filter = userIds && userIds.length ? { userId: { $in: userIds }, warnLevel: { $gt: 0 } } : { warnLevel: { $gt: 0 } };
        const docs = await TaskMember.find(filter);

        for (const doc of docs) {
            const prev = doc.warnLevel;
            doc.warnLevel = 0;
            await doc.save();
            await discord.applyWarnRole(doc.userId, 0);

            await WarningLog.create({
                userId: doc.userId,
                username: doc.username,
                type: "unwarn",
                warnLevel: 0,
                reason: `تصفية الورنات من الويب (${prev} ➔ 0)`,
                sentBy: "web_dashboard",
                sentByUsername: "Web Dashboard"
            });
        }

        await discord.refreshTaskFormsInDiscord().catch(() => null);
        await discord.sendLog("🧹 تصفية الورنات (الويب)", `تم تصفية الورنات عن **${docs.length}** عضو.`, "success");

        return res.json({ clearedCount: docs.length });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/tasks/refresh", requireAuth, async (req, res) => {
    try {
        const result = await discord.refreshTaskFormsInDiscord();
        return res.json(result);
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/members/:userId/warn", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const { userId } = req.params;
        const { warnLevel, reason } = req.body || {};
        const nextLevel = Math.max(0, Math.min(3, Number(warnLevel)));
        if (!Number.isFinite(nextLevel)) {
            return res.status(400).json({ error: "درجة الورن غير صالحة (0-3)." });
        }

        const doc = await TaskMember.findOne({ userId });
        if (!doc) return res.status(404).json({ error: "العضو غير موجود في الفورم." });

        const prev = doc.warnLevel;
        doc.warnLevel = nextLevel;
        if (reason) doc.lastWarnReason = String(reason).trim();
        doc.lastWarnAt = new Date();
        await doc.save();

        await discord.applyWarnRole(userId, nextLevel);
        await discord.refreshTaskFormsInDiscord().catch(() => null);

        await WarningLog.create({
            userId,
            username: doc.username,
            type: nextLevel > prev ? "warn" : "unwarn",
            warnLevel: nextLevel,
            reason: String(reason || `تعديل من لوحة الويب (${prev} ➔ ${nextLevel})`),
            sentBy: "web_dashboard",
            sentByUsername: "Web Dashboard"
        });

        return res.json({ member: doc });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.delete("/api/members/:userId", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const { userId } = req.params;
        const removed = await TaskMember.findOneAndDelete({ userId });
        if (!removed) return res.status(404).json({ error: "العضو غير موجود." });

        await TaskSelection.updateOne({ key: "active_selection" }, { $pull: { userIds: userId } });
        await discord.refreshTaskFormsInDiscord().catch(() => null);
        await discord.sendLog("➖ إزالة عضو من الفورم (الويب)", `تمت إزالة <@${userId}> من فورم التاسكات.`);

        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// جلب تفاصيل ورولات عضو محدد بالـ User ID
app.get("/api/members/:userId/roles", requireAuth, async (req, res) => {
    try {
        const { userId } = req.params;
        const [gm, allRoles] = await Promise.all([
            discord.fetchGuildMember(userId),
            discord.fetchGuildRoles()
        ]);

        if (!gm) {
            return res.status(404).json({ error: "لم يتم العثور على هذا العضو في السيرفر." });
        }

        const roleMap = new Map(allRoles.map((r) => [r.id, r]));
        const memberRoles = (gm.roles || [])
            .map((rId) => roleMap.get(rId))
            .filter(Boolean)
            .sort((a, b) => b.position - a.position);

        const avatarUrl = gm.user?.avatar
            ? `https://cdn.discordapp.com/avatars/${gm.user.id}/${gm.user.avatar}.png?size=128`
            : `https://cdn.discordapp.com/embed/avatars/0.png`;

        return res.json({
            member: {
                userId: gm.user.id,
                username: gm.user.username,
                displayName: gm.nick || gm.user.global_name || gm.user.username,
                avatarUrl,
                roles: memberRoles
            }
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/members/:userId/roles", requireAuth, requirePerm("canManageMemberRoles"), async (req, res) => {
    try {
        const { userId } = req.params;
        const { action, roleId } = req.body || {};
        if (!roleId) return res.status(400).json({ error: "اختر الرول." });

        const config = await BotConfig.findOne({ key: "main" }).lean();
        const actorId = req.auth.userId;
        if (actorId === userId && (req.auth.perms.isSelfRoleBlocked || config?.noSelfRoleUserIds?.includes(actorId))) {
            return res.status(403).json({ error: "🚫 غير مسموح لك تعديل رولاتك بنفسك." });
        }

        if (action === "add") {
            await discord.addMemberRole(userId, roleId);
            await discord.sendLog("➕ إضافة رول (الويب)", `تم إضافة رول <@&${roleId}> إلى <@${userId}>.`);
        } else {
            await discord.removeMemberRole(userId, roleId);
            await discord.sendLog("➖ إزالة رول (الويب)", `تم إزالة رول <@&${roleId}> من <@${userId}>.`);
        }

        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// =====================================================
// الإجازات (متطابقة مع الديسكورد)
// =====================================================

app.get("/api/leaves", requireAuth, async (req, res) => {
    try {
        const leaves = await LeaveSession.find({}).sort({ createdAt: -1 }).limit(100).lean();
        return res.json({ leaves });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/leaves/add", requireAuth, requirePerm("canManageLeaves"), async (req, res) => {
    try {
        const { userId, days, reason } = req.body || {};
        const d = Number(days);
        const cleanReason = String(reason || "").trim();
        if (!userId || !Number.isInteger(d) || d < 1 || d > 365 || !cleanReason) {
            return res.status(400).json({ error: "تأكد من إدخال User ID صحيح وعدد أيام (1-365) وسبب." });
        }

        const gm = await discord.fetchGuildMember(userId);
        const username = gm?.user?.username || userId;
        const now = new Date();
        const expectedEndDate = new Date(now.getTime() + d * 24 * 60 * 60 * 1000);

        const leave = await LeaveSession.create({
            userId,
            username,
            reason: cleanReason,
            durationDays: d,
            startTime: now,
            expectedEndDate,
            status: "active",
            approvedBy: "web_dashboard"
        });

        await discord.applyLeaveRole(userId, true);
        await discord.sendDirectMessage(
            userId,
            `## 🏖️ تم تسجيل إجازة لك من الإدارة\n\n📅 **المدة:** ${d} يوم\n📝 **السبب:** ${cleanReason}\n\n👮 **الجهة:** إدارة Elfaklhany Gang`
        );
        await discord.sendLog("➕ إضافة إجازة (الويب)", `تم تسجيل إجازة لـ <@${userId}> لمدة **${d} يوم**.\n📝 السبب: ${cleanReason}`);

        return res.json({ leave });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/leaves/:id/approve", requireAuth, requirePerm("canManageLeaves"), async (req, res) => {
    try {
        const leave = await LeaveSession.findById(req.params.id);
        if (!leave || leave.status !== "pending") {
            return res.status(400).json({ error: "الطلب غير موجود أو تم البت فيه." });
        }

        const now = new Date();
        leave.status = "active";
        leave.startTime = now;
        leave.expectedEndDate = new Date(now.getTime() + leave.durationDays * 24 * 60 * 60 * 1000);
        leave.approvedBy = "web_dashboard";
        await leave.save();

        await discord.applyLeaveRole(leave.userId, true);
        await discord.sendDirectMessage(
            leave.userId,
            `## ✅ تمت الموافقة على طلب إجازتك\n\n📅 **المدة:** ${leave.durationDays} يوم\n\n👮 **الجهة:** إدارة Elfaklhany Gang`
        );
        const leaveRoom = (process.env.LEAVE_FORM_ROOM_ID || "").trim();
        if (leaveRoom) {
            await discord.sendChannelMessage(
                leaveRoom,
                `👤 **العضو:** <@${leave.userId}>\n📅 **المدة:** ${leave.durationDays} يوم\n👮 **الجهة:** إدارة Elfaklhany Gang`,
                { title: "✅ تمت الموافقة على طلب إجازة", mention: `<@${leave.userId}>`, style: "embed" }
            ).catch(() => null);
        }
        await discord.sendLog("✅ موافقة على إجازة (الويب)", `تمت الموافقة على إجازة <@${leave.userId}> لمدة **${leave.durationDays} يوم**.`, "success");

        return res.json({ leave });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/leaves/:id/reject", requireAuth, requirePerm("canManageLeaves"), async (req, res) => {
    try {
        const reason = String(req.body?.reason || "").trim();
        if (!reason) return res.status(400).json({ error: "سبب الرفض إلزامي." });
        const leave = await LeaveSession.findById(req.params.id);
        if (!leave || leave.status !== "pending") {
            return res.status(400).json({ error: "الطلب غير موجود أو تم البت فيه." });
        }

        leave.status = "rejected";
        leave.rejectedBy = "web_dashboard";
        leave.rejectionReason = reason;
        await leave.save();

        await discord.sendDirectMessage(
            leave.userId,
            `## ❌ تم رفض طلب إجازتك\n\n📝 **السبب:** ${reason}\n\n👮 **الجهة:** إدارة Elfaklhany Gang`
        );
        const leaveRoom = (process.env.LEAVE_FORM_ROOM_ID || "").trim();
        if (leaveRoom) {
            await discord.sendChannelMessage(
                leaveRoom,
                `👤 **العضو:** <@${leave.userId}>\n📅 **المدة المطلوبة:** ${leave.durationDays} يوم\n📝 **السبب:** ${reason}\n👮 **الجهة:** إدارة Elfaklhany Gang`,
                { title: "❌ تم رفض طلب إجازة", mention: `<@${leave.userId}>`, style: "embed" }
            ).catch(() => null);
        }
        await discord.sendLog("❌ رفض إجازة (الويب)", `تم رفض طلب إجازة <@${leave.userId}>.\n📝 السبب: ${reason}`, "warn");

        return res.json({ leave });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/leaves/:id/stop", requireAuth, requirePerm("canManageLeaves"), async (req, res) => {
    try {
        const reason = String(req.body?.reason || "").trim();
        if (!reason) return res.status(400).json({ error: "سبب إيقاف الإجازة إلزامي." });
        const leave = await LeaveSession.findById(req.params.id);
        if (!leave || leave.status !== "active") {
            return res.status(400).json({ error: "الإجازة غير نشطة." });
        }

        leave.status = "completed";
        leave.endTime = new Date();
        leave.rejectionReason = `إيقاف مبكر: ${reason}`;
        await leave.save();

        await discord.applyLeaveRole(leave.userId, false);
        await discord.sendDirectMessage(
            leave.userId,
            `## 🛑 تم إيقاف إجازتك من الإدارة\n\n📝 **السبب:** ${reason}\n🎖️ تم سحب رول الإجازة، برجاء العودة للعمل.\n\n👮 **الجهة:** إدارة Elfaklhany Gang`
        );
        await discord.sendLog("🛑 إيقاف إجازة (الويب)", `تم إيقاف إجازة <@${leave.userId}>.\n📝 السبب: ${reason}`, "warn");

        return res.json({ leave });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/leaves/:id/extend", requireAuth, requirePerm("canManageLeaves"), async (req, res) => {
    try {
        const extraDays = Number(req.body?.extraDays);
        if (!Number.isInteger(extraDays) || extraDays < 1 || extraDays > 365) {
            return res.status(400).json({ error: "عدد الأيام الإضافية غير صحيح (1-365)." });
        }
        const leave = await LeaveSession.findById(req.params.id);
        if (!leave || leave.status !== "active") {
            return res.status(400).json({ error: "الإجازة غير نشطة." });
        }

        const base = leave.expectedEndDate ? new Date(leave.expectedEndDate) : new Date();
        leave.expectedEndDate = new Date(base.getTime() + extraDays * 24 * 60 * 60 * 1000);
        leave.durationDays += extraDays;
        await leave.save();

        await discord.sendDirectMessage(
            leave.userId,
            `## ⏱️ تم تمديد إجازتك\n\n📅 **المدة المضافة:** ${extraDays} يوم\n👮 **الجهة:** إدارة Elfaklhany Gang`
        );
        await discord.sendLog("⏱️ تمديد إجازة (الويب)", `تم تمديد إجازة <@${leave.userId}> بـ **${extraDays} يوم** إضافية.`);

        return res.json({ leave });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/leaves/purge", requireAuth, requirePerm("canDeleteOrReset"), async (req, res) => {
    try {
        const leaveRoom = (process.env.LEAVE_FORM_ROOM_ID || "").trim();
        if (!leaveRoom) return res.status(400).json({ error: "LEAVE_FORM_ROOM_ID غير محدد." });
        const deletedCount = await discord.purgeChannelMessages(leaveRoom, { keepLeaveForm: true });
        await discord.sendLog("🧹 مسح روم الإجازات (الويب)", `تم مسح **${deletedCount}** رسالة من روم الإجازات مع الإبقاء على فورم التقديم.`);
        return res.json({ deletedCount });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// =====================================================
// الفويسات
// =====================================================

app.get("/api/voices", requireAuth, async (req, res) => {
    try {
        const [channels, lockedDocs, config] = await Promise.all([
            discord.fetchGuildChannels().catch(() => []),
            LockedVoiceChannel.find({}).sort({ lockedAt: -1 }).lean(),
            BotConfig.findOne({ key: "main" }).lean()
        ]);
        const voices = channels.filter((c) => c.type === 2 || c.type === 13);
        return res.json({
            voices,
            lockedVoices: lockedDocs,
            voiceViewRoleIds: config?.voiceViewRoleIds || []
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/voices/lock", requireAuth, requirePerm("canManageVoices"), async (req, res) => {
    try {
        const channelIds = Array.isArray(req.body?.channelIds) ? req.body.channelIds : [];
        if (!channelIds.length) return res.status(400).json({ error: "اختر فويس واحد على الأقل." });

        for (const chId of channelIds) {
            await discord.lockVoiceChannel(chId, "Web Dashboard");
        }
        await discord.sendLog("🔒 قفل فويسات (الويب)", `تم قفل: ${channelIds.map((id) => `<#${id}>`).join("، ")}`, "warn");
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/voices/unlock", requireAuth, requirePerm("canManageVoices"), async (req, res) => {
    try {
        const channelIds = Array.isArray(req.body?.channelIds) ? req.body.channelIds : [];
        if (!channelIds.length) return res.status(400).json({ error: "اختر فويس واحد على الأقل." });

        for (const chId of channelIds) {
            await discord.unlockVoiceChannel(chId);
        }
        await discord.sendLog("🔓 فتح فويسات (الويب)", `تم فتح: ${channelIds.map((id) => `<#${id}>`).join("، ")}`, "success");
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// =====================================================
// الراديو
// =====================================================

app.post("/api/radio/update", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const { radioNumber, password, creatorName, notes } = req.body || {};
        if (!radioNumber || !password) {
            return res.status(400).json({ error: "رقم الراديو والباسورد مطلوبان." });
        }
        await discord.publishRadioFromWeb({
            radioNumber: String(radioNumber).trim(),
            password: String(password).trim(),
            creatorName: String(creatorName || "الإدارة").trim(),
            notes: String(notes || "").trim()
        });
        await discord.sendLog("📡 تحديث الراديو (الويب)", `📻 الرقم: \`${radioNumber}\` | 🔒 الباسورد: \`${password}\``);
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/radio/reset", requireAuth, requirePerm("canDeleteOrReset"), async (req, res) => {
    try {
        const deletedCount = await discord.resetRadioChannelFromWeb();
        await discord.sendLog("📡 تصفير الراديو (الويب)", `تم مسح **${deletedCount}** رسالة وإعادة تفعيل إنشاء الراديو.`);
        return res.json({ deletedCount });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// =====================================================
// إرسال وتصفية الرسائل
// =====================================================

app.post("/api/messages/send", requireAuth, requirePerm("canSendMessages"), async (req, res) => {
    try {
        const {
            targetType,
            targetId,
            message,
            author,
            title,
            footer,
            imageUrl,
            thumbnailUrl,
            color,
            mention,
            style
        } = req.body || {};
        if (!targetId || (!message && !title)) {
            return res.status(400).json({ error: "الوجهة ومحتوى الرسالة مطلوبان." });
        }

        const msgOptions = { author, title, footer, imageUrl, thumbnailUrl, color, mention, style };

        if (targetType === "dm") {
            const result = await discord.sendDirectMessage(targetId, message || " ", msgOptions);
            if (!result.delivered) {
                return res.status(400).json({ error: "الخاص مقفول عند العضو ولا يوجد روم احتياطي." });
            }
        } else {
            await discord.sendChannelMessage(targetId, message || " ", msgOptions);
        }

        await MessageLog.create({
            senderId: "web_dashboard",
            senderUsername: "Web Dashboard",
            targetType: targetType === "dm" ? "dm" : "channel",
            targetId,
            targetLabel: targetId,
            content: message || title || ""
        });

        await discord.sendLog("📨 رسالة من البوت (الويب)", `تم إرسال رسالة إلى ${targetType === "dm" ? `<@${targetId}>` : `<#${targetId}>`}.`);
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.get("/api/channels/:id/messages", requireAuth, async (req, res) => {
    try {
        const msgs = await discord.fetchChannelMessages(req.params.id, 50);
        return res.json({ messages: msgs });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/channels/:id/purge", requireAuth, requirePerm("canDeleteOrReset"), async (req, res) => {
    try {
        const channelId = req.params.id;
        const messageIds = Array.isArray(req.body?.messageIds) ? req.body.messageIds : null;
        const deletedCount = messageIds && messageIds.length
            ? await discord.deleteSpecificMessages(channelId, messageIds)
            : await discord.purgeChannelMessages(channelId, { keepLeaveForm: false });

        await discord.sendLog("🗑️ تصفية رسائل روم (الويب)", `تم مسح **${deletedCount}** رسالة من <#${channelId}>.`, "warn");
        return res.json({ deletedCount });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// =====================================================
// الصلاحيات والإعدادات + حالة البوت + ريست البوت
// =====================================================

app.get("/api/config", requireAuth, async (req, res) => {
    try {
        let config = await BotConfig.findOne({ key: "main" }).lean();
        if (!config) config = await BotConfig.create({ key: "main" });
        return res.json({ config });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.put("/api/config", requireAuth, requirePerm("canConfigureRoles"), async (req, res) => {
    try {
        const allowedFields = [
            "warnManagerRoles",
            "leaveManagerRoles",
            "moneyCollectorRoles",
            "noSelfRoleUserIds",
            "userRanks",
            "voiceViewRoleIds",
            "botPresenceStatus",
            "themeColors"
        ];

        const update = {};
        for (const field of allowedFields) {
            if (req.body && req.body[field] !== undefined) {
                update[field] = req.body[field];
            }
        }

        const config = await BotConfig.findOneAndUpdate(
            { key: "main" },
            { $set: update },
            { upsert: true, new: true }
        ).lean();

        await AuditLog.create({
            adminId: "web_dashboard",
            adminUsername: "Web Dashboard",
            action: "web_config_update",
            details: `تحديث الإعدادات من الويب: ${Object.keys(update).join("، ")}`
        });

        return res.json({ config });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

const fs = require("fs");
const ENV_KEYS_EDITABLE = [
    "GUILD_ID",
    "LOG_CHANNEL_ID",
    "TASK_FORM_CHANNEL_ID",
    "WARN_CHANNEL_ID",
    "LEAVE_FORM_ROOM_ID",
    "LEAVE_ALERT_CHANNEL_ID",
    "RADIO_CHANNEL_ID",
    "CRAFTING_CHANNEL_ID",
    "LAUNDRY_CHANNEL_ID",
    "WARN_ROLE_1_ID",
    "WARN_ROLE_2_ID",
    "WARN_ROLE_3_ID",
    "FAKHANY_ROLE_ID",
    "NEW_FAKHANY_ROLE_ID",
    "LEAVE_ROLE_ID"
];

app.get("/api/system-ids", requireAuth, (req, res) => {
    const ids = {};
    for (const k of ENV_KEYS_EDITABLE) {
        ids[k] = (process.env[k] || "").trim();
    }
    return res.json({ ids });
});

app.put("/api/system-ids", requireAuth, requirePerm("canConfigureRoles"), (req, res) => {
    try {
        const incoming = req.body?.ids || {};
        const envFiles = [
            path.resolve(__dirname, ".env"),
            path.resolve(__dirname, "..", "Elfaklhany Work", ".env")
        ];

        for (const k of ENV_KEYS_EDITABLE) {
            if (incoming[k] !== undefined) {
                process.env[k] = String(incoming[k]).trim();
            }
        }

        for (const envPath of envFiles) {
            if (!fs.existsSync(envPath)) continue;
            const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
            const seen = new Set();
            const out = lines.map((line) => {
                for (const k of ENV_KEYS_EDITABLE) {
                    if (new RegExp(`^\\s*${k}\\s*=`).test(line)) {
                        seen.add(k);
                        return `${k}=${process.env[k] || ""}`;
                    }
                }
                return line;
            });
            for (const k of ENV_KEYS_EDITABLE) {
                if (!seen.has(k) && process.env[k]) {
                    out.push(`${k}=${process.env[k]}`);
                }
            }
            fs.writeFileSync(envPath, out.join("\n"), "utf8");
        }

        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/bot/reset", requireAuth, requirePerm("canFullReset"), async (req, res) => {
    try {
        // 1) إيقاف جميع الإجازات النشطة وسحب رول الإجازة من أصحابها
        const activeLeaves = await LeaveSession.find({ status: "active" }).lean();
        for (const lv of activeLeaves) {
            await discord.applyLeaveRole(lv.userId, false).catch(() => null);
        }

        // 2) سحب رولات الورن من الأعضاء وتصفير الورنات مع إبقاء الأعضاء في الفورم
        const warnedMembers = await TaskMember.find({ warnLevel: { $gt: 0 } }).lean();
        for (const tm of warnedMembers) {
            await discord.applyWarnRole(tm.userId, 0).catch(() => null);
        }

        await Promise.all([
            LeaveSession.deleteMany({}),
            TaskMember.updateMany({}, { $set: { warnLevel: 0, lastWarnReason: "", lastWarnAt: null } }),
            TaskSelection.deleteMany({}),
            WarningLog.deleteMany({}),
            AuditLog.deleteMany({}),
            MessageLog.deleteMany({}),
            RulesAcceptance.deleteMany({})
        ]);

        // 3) مسح كل رسائل روم اللوج
        let purgedLogCount = 0;
        const logChannelId = (process.env.LOG_CHANNEL_ID || "").trim();
        if (logChannelId) {
            purgedLogCount = await discord.purgeChannelMessages(logChannelId, { keepLeaveForm: false }).catch(() => 0);
        }

        // 4) تحديث الفورمات في مكانها بدون حذفها
        await discord.refreshTaskFormsInDiscord().catch(() => null);

        await discord.sendLog(
            "🧹 ريست كامل للبوت (الويب)",
            `تم إيقاف الإجازات النشطة، تصفير الورنات، مسح السجلات وروم اللوج (**${purgedLogCount}** رسالة)، وتحديث الفورمات في مكانها.`,
            "warn"
        );
        return res.json({ ok: true, purgedLogCount });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// =====================================================
// خانة التصنيع (للمشرف العام فيما فوق فقط)
// =====================================================

app.get("/api/crafting", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const items = await CraftingItem.find({}).sort({ sortOrder: 1, name: 1 }).lean();
        return res.json({ items });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/crafting", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const { name, category, imageUrl, note, materials } = req.body || {};
        const cleanName = String(name || "").trim();
        if (!cleanName) return res.status(400).json({ error: "اسم الصنف مطلوب." });

        const cleanMaterials = Array.isArray(materials)
            ? materials
                  .map((m) => ({
                      name: String(m.name || "").trim(),
                      qty: Math.max(1, Number(m.qty) || 1),
                      added: Math.max(0, Number(m.added) || 0)
                  }))
                  .filter((m) => m.name)
            : [];

        const itemId = `custom_${Date.now()}`;
        const count = await CraftingItem.countDocuments();
        const doc = await CraftingItem.create({
            itemId,
            name: cleanName,
            category: ["weapons", "tools", "medical"].includes(category) ? category : "weapons",
            imageUrl: String(imageUrl || "").trim(),
            note: String(note || "").trim(),
            materials: cleanMaterials.length ? cleanMaterials : [{ name: "حديد", qty: 10, added: 0 }],
            sortOrder: count + 1
        });

        await discord.refreshCraftingFormInDiscord().catch(() => null);
        await discord.sendLog("⚒️ إضافة صنف تصنيع (الويب)", `أضاف <@${req.auth.userId}> الصنف **${cleanName}** في طاولة التصنيع.`, "success");
        return res.json({ item: doc });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.put("/api/crafting/:itemId", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const { itemId } = req.params;
        const { name, category, imageUrl, note, materials } = req.body || {};
        const update = {};
        if (name !== undefined && String(name).trim()) update.name = String(name).trim();
        if (["weapons", "tools", "medical"].includes(category)) update.category = category;
        if (imageUrl !== undefined) update.imageUrl = String(imageUrl || "").trim();
        if (note !== undefined) update.note = String(note || "").trim();
        if (Array.isArray(materials)) {
            update.materials = materials
                .map((m) => ({
                    name: String(m.name || "").trim(),
                    qty: Math.max(1, Number(m.qty) || 1),
                    added: Math.max(0, Number(m.added) || 0)
                }))
                .filter((m) => m.name);
        }

        const doc = await CraftingItem.findOneAndUpdate({ itemId }, { $set: update }, { new: true }).lean();
        if (!doc) return res.status(404).json({ error: "الصنف غير موجود." });

        await discord.refreshCraftingFormInDiscord().catch(() => null);
        await discord.sendLog("⚒️ تعديل صنف تصنيع (الويب)", `عدّل <@${req.auth.userId}> الصنف **${doc.name}**.`);
        return res.json({ item: doc });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.delete("/api/crafting/:itemId", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const doc = await CraftingItem.findOneAndDelete({ itemId: req.params.itemId }).lean();
        if (!doc) return res.status(404).json({ error: "الصنف غير موجود." });

        await discord.refreshCraftingFormInDiscord().catch(() => null);
        await discord.sendLog("🗑️ حذف صنف تصنيع (الويب)", `حذف <@${req.auth.userId}> الصنف **${doc.name}** من طاولة التصنيع.`, "warn");
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/crafting/bulk-added", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const { mode, value } = req.body || {};
        const num = Number(value) || 0;
        const all = await CraftingItem.find({});

        for (const item of all) {
            item.materials = item.materials.map((m) => ({
                name: m.name,
                qty: m.qty,
                added: mode === "bump" ? Math.max(0, (m.added || 0) + num) : Math.max(0, num)
            }));
            await item.save();
        }

        await discord.refreshCraftingFormInDiscord().catch(() => null);
        await discord.sendLog(
            "⚡ تعديل جماعي للتصنيع (الويب)",
            `عدّل <@${req.auth.userId}> العدد المضاف على **جميع الأصناف والمواد** (${mode === "bump" ? (num >= 0 ? `+${num}` : num) : `تعيين إلى ${num}`}).`
        );
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/crafting/refresh", requireAuth, requirePerm("canManageWarns"), async (req, res) => {
    try {
        const result = await discord.refreshCraftingFormInDiscord();
        return res.json(result);
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

// =====================================================
// نظام غسيل الأموال (لـ Owner / Co-Owner / مسئول غسيل)
// =====================================================

app.get("/api/laundry", requireAuth, requirePerm("canManageLaundry"), async (req, res) => {
    try {
        let [config, botConfig, requests] = await Promise.all([
            LaundryConfig.findOne({ key: "main" }).lean(),
            BotConfig.findOne({ key: "main" }).lean(),
            LaundryRequest.find({}).sort({ createdAt: -1 }).limit(150).lean()
        ]);

        if (!config || !Array.isArray(config.tiers) || !config.tiers.length) {
            config = await LaundryConfig.findOneAndUpdate(
                { key: "main" },
                {
                    $setOnInsert: {
                        key: "main",
                        isOpen: true,
                        statusNote: "متاح لاستلام طلبات الغسيل الآن",
                        tiers: [
                            {
                                tierId: "tier_vip_90",
                                label: "نسبة VIP (90%)",
                                pct: 90,
                                unitAmount: 7500,
                                materials: [
                                    { name: "ورق طباعة", qty: 2, mode: "per_unit", perAmount: 7500 },
                                    { name: "حبر طباعة", qty: 1, mode: "per_wash", perAmount: 7500 }
                                ]
                            },
                            {
                                tierId: "tier_std_76",
                                label: "نسبة أقل (76%)",
                                pct: 76,
                                unitAmount: 7500,
                                materials: [{ name: "ورق طباعة", qty: 1, mode: "per_unit", perAmount: 7500 }]
                            }
                        ]
                    }
                },
                { upsert: true, new: true }
            ).lean();
        }

        return res.json({
            config,
            notifyUserIds: botConfig?.laundryNotifyUserIds || [],
            requests
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.put("/api/laundry/config", requireAuth, requirePerm("canManageLaundry"), async (req, res) => {
    try {
        const { tiers, notifyUserIds, isOpen, statusNote } = req.body || {};
        const configSet = {};

        if (typeof isOpen === "boolean") {
            configSet.isOpen = isOpen;
        }
        if (statusNote !== undefined) {
            configSet.statusNote = String(statusNote || "").trim();
        }
        if (Array.isArray(tiers)) {
            configSet.tiers = tiers
                .map((t, idx) => {
                    const redPerUnit = Math.max(1, Number(t.redPerUnit) || Number(t.unitAmount) || 7500);
                    const greenPerUnit = Math.max(
                        1,
                        Number(t.greenPerUnit) || Math.floor(redPerUnit * ((Number(t.pct) || 87) / 100))
                    );
                    const pct = Math.max(1, Math.min(100, Math.round((greenPerUnit / redPerUnit) * 100)));
                    return {
                        tierId: String(t.tierId || `tier_${Date.now()}_${idx}`).trim(),
                        label: String(t.label || "نسبة غسيل").trim(),
                        redPerUnit,
                        greenPerUnit,
                        pct,
                        unitAmount: redPerUnit,
                        minAmount: Math.max(0, Number(t.minAmount) || 0),
                        maxAmount: Math.max(0, Number(t.maxAmount) || 0),
                        buttonStyle: ["primary", "secondary", "success", "danger"].includes(t.buttonStyle)
                            ? t.buttonStyle
                            : idx === 0
                              ? "primary"
                              : "secondary",
                        materials: Array.isArray(t.materials)
                            ? t.materials
                                  .map((m) => ({
                                      name: String(m.name || "").trim(),
                                      qty: Math.max(1, Number(m.qty) || 1),
                                      mode: m.mode === "per_order" || m.mode === "per_wash" ? "per_order" : "per_washes",
                                      everyWashes: Math.max(1, Number(m.everyWashes) || 1),
                                      perAmount: redPerUnit
                                  }))
                                  .filter((m) => m.name)
                            : []
                    };
                })
                .filter((t) => t.label);
        }

        if (Object.keys(configSet).length) {
            await LaundryConfig.findOneAndUpdate(
                { key: "main" },
                { $set: configSet },
                { upsert: true }
            );
        }

        if (Array.isArray(notifyUserIds)) {
            const cleanIds = [...new Set(notifyUserIds.map((id) => String(id).trim()).filter(Boolean))];
            await BotConfig.findOneAndUpdate(
                { key: "main" },
                { $set: { laundryNotifyUserIds: cleanIds } },
                { upsert: true }
            );
        }

        await discord.refreshLaundryFormInDiscord().catch(() => null);
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.delete("/api/laundry/requests/:id", requireAuth, requirePerm("canManageLaundry"), async (req, res) => {
    try {
        await LaundryRequest.findByIdAndDelete(req.params.id);
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/laundry/requests/manual", requireAuth, requirePerm("canManageLaundry"), async (req, res) => {
    try {
        const { userId, tierId, dirtyAmount } = req.body || {};
        const cleanUid = String(userId || "").trim();
        const dirty = Math.floor(Number(dirtyAmount) || 0);
        if (!cleanUid || dirty < 100) {
            return res.status(400).json({ error: "أدخل User ID صحيح ومبلغ لا يقل عن 100." });
        }

        const config = await LaundryConfig.findOne({ key: "main" }).lean();
        const tier = (config?.tiers || []).find((t) => t.tierId === tierId) || config?.tiers?.[0];
        if (!tier) return res.status(400).json({ error: "لا توجد مستويات غسيل مهيأة." });

        const redUnit = Math.max(1, Number(tier.redPerUnit) || Number(tier.unitAmount) || 7500);
        const greenUnit = Math.max(1, Number(tier.greenPerUnit) || Math.floor(redUnit * ((Number(tier.pct) || 87) / 100)));
        const pct = Math.round((greenUnit / redUnit) * 1000) / 10;
        const washCount = Math.max(1, Math.ceil(dirty / redUnit));
        const cleanAmount = Math.floor(dirty * (greenUnit / redUnit));

        const mats = (tier.materials || []).map((m) => {
            const isFixed = m.mode === "per_order" || m.mode === "per_wash";
            const every = Math.max(1, Number(m.everyWashes) || 1);
            const times = isFixed ? 1 : Math.max(1, Math.ceil(washCount / every));
            return { name: m.name, qty: (Number(m.qty) || 1) * times };
        });
        const materialsSummary = mats.map((m) => `${m.name} ×${m.qty}`).join("، ") || "بدون موارد";

        const member = await discord.fetchGuildMember(cleanUid);
        const username = member?.nick || member?.user?.global_name || member?.user?.username || cleanUid;

        const doc = await LaundryRequest.create({
            userId: cleanUid,
            username,
            dirtyAmount: dirty,
            tierId: tier.tierId,
            tierLabel: tier.label,
            pct,
            cleanAmount,
            unitAmount: redUnit,
            washCount,
            materials: mats,
            materialsSummary,
            status: "approved",
            reviewedBy: req.auth.userId,
            reviewedByUsername: req.auth.displayName || req.auth.userId,
            reviewedAt: new Date()
        });

        return res.json({ ok: true, request: doc });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/laundry/logs/clear", requireAuth, requirePerm("canDeleteOrReset"), async (req, res) => {
    try {
        await LaundryRequest.deleteMany({ status: { $in: ["approved", "rejected"] } });
        return res.json({ ok: true });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/laundry/requests/:id/approve", requireAuth, requirePerm("canManageLaundry"), async (req, res) => {
    try {
        const doc = await LaundryRequest.findById(req.params.id);
        if (!doc) return res.status(404).json({ error: "الطلب غير موجود." });
        if (doc.status !== "pending") return res.status(400).json({ error: "تمت مراجعة هذا الطلب مسبقًا." });

        doc.status = "approved";
        doc.reviewedBy = req.auth.userId;
        doc.reviewedByUsername = req.auth.displayName || req.auth.userId;
        doc.reviewedAt = new Date();
        await doc.save();

        await discord
            .sendDirectMessage(
                doc.userId,
                `## ✅ تمت الموافقة على طلب غسيل الأموال\n\n🔴 **المبلغ غير المغسول:** $${doc.dirtyAmount.toLocaleString()}\n🟢 **الصافي المستلم:** $${doc.cleanAmount.toLocaleString()} (${doc.pct}%)\n👮 **بواسطة المسئول:** <@${req.auth.userId}>`
            )
            .catch(() => null);

        return res.json({ ok: true, request: doc });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/laundry/requests/:id/reject", requireAuth, requirePerm("canManageLaundry"), async (req, res) => {
    try {
        const reason = String(req.body?.reason || "بدون سبب").trim();
        const doc = await LaundryRequest.findById(req.params.id);
        if (!doc) return res.status(404).json({ error: "الطلب غير موجود." });
        if (doc.status !== "pending") return res.status(400).json({ error: "تمت مراجعة هذا الطلب مسبقًا." });

        doc.status = "rejected";
        doc.rejectionReason = reason;
        doc.reviewedBy = req.auth.userId;
        doc.reviewedByUsername = req.auth.displayName || req.auth.userId;
        doc.reviewedAt = new Date();
        await doc.save();

        await discord
            .sendDirectMessage(
                doc.userId,
                `## ❌ تم رفض طلب غسيل الأموال\n\n🔴 **المبلغ:** $${doc.dirtyAmount.toLocaleString()}\n📝 **السبب:** ${reason}`
            )
            .catch(() => null);

        return res.json({ ok: true, request: doc });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.post("/api/laundry/refresh", requireAuth, requirePerm("canManageLaundry"), async (req, res) => {
    try {
        const channelId = String(req.body?.channelId || "").trim() || null;
        const result = await discord.refreshLaundryFormInDiscord(channelId);
        return res.json(result);
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.get("/api/logs", requireAuth, async (req, res) => {
    try {
        const logChannelId = (process.env.LOG_CHANNEL_ID || "").trim();
        const [warningLogs, auditLogs, messageLogs, rulesAcceptances, lockedVoices, discordLogs] =
            await Promise.all([
                WarningLog.find({}).sort({ createdAt: -1 }).limit(100).lean(),
                AuditLog.find({}).sort({ createdAt: -1 }).limit(100).lean(),
                MessageLog.find({}).sort({ createdAt: -1 }).limit(100).lean(),
                RulesAcceptance.find({}).sort({ acceptedAt: -1 }).limit(100).lean(),
                LockedVoiceChannel.find({}).sort({ lockedAt: -1 }).lean(),
                logChannelId ? discord.fetchChannelMessages(logChannelId, 50).catch(() => []) : Promise.resolve([])
            ]);

        return res.json({
            warningLogs,
            auditLogs,
            messageLogs,
            rulesAcceptances,
            lockedVoices,
            discordLogs
        });
    } catch (err) {
        return res.status(500).json({ error: err.message });
    }
});

app.get("*", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

async function start() {
    await mongoose.connect(process.env.MONGO_URI);
    console.log("✅ Web Dashboard connected to MongoDB");
    app.listen(PORT, () => {
        console.log(`🌐 Elfaklhany Web Dashboard running on http://localhost:${PORT}`);
    });
}

if (require.main === module) {
    start().catch((err) => {
        console.error("❌ Failed to start Web Dashboard:", err);
        process.exit(1);
    });
}

app.app = app;
app.start = start;
module.exports = app;
