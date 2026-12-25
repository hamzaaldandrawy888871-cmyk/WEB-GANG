const fs = require("fs");
const path = require("path");
const {
    REST,
    Routes,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    PermissionFlagsBits
} = require("discord.js");
const { createCanvas, loadImage } = require("@napi-rs/canvas");

const {
    TaskMember,
    TaskSelection,
    FormState,
    LockedVoiceChannel,
    BotConfig,
    CraftingItem,
    LaundryConfig
} = require("./models");

const rest = new REST({ version: "10" }).setToken(process.env.TOKEN || "");
const GUILD_ID = (process.env.GUILD_ID || "").trim();

const RADIO_PANEL_KEY = "radio_control_panel";
const RADIO_INFO_KEY = "radio_info_message";
const TASK_FORM_KEY = "task_warn_form";
const TASK_SELECTION_KEY = "task_selection_form";
const LEAVE_PANEL_TITLE = "🏖️ نظام تسجيل وطلب الإجازات";

function getWarnRoleIds() {
    return [
        (process.env.WARN_ROLE_1_ID || "").trim(),
        (process.env.WARN_ROLE_2_ID || "").trim(),
        (process.env.WARN_ROLE_3_ID || "").trim()
    ];
}

function getFakhanyRoleIds() {
    return [
        (process.env.FAKHANY_ROLE_ID || "").trim(),
        (process.env.NEW_FAKHANY_ROLE_ID || "").trim()
    ].filter(Boolean);
}

function parseHexColor(hex, fallback) {
    const clean = String(hex || "").trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{6}$/.test(clean)) {
        return parseInt(clean, 16);
    }
    return fallback;
}

async function getThemeColors() {
    const doc = await BotConfig.findOne({ key: "main" }).lean().catch(() => null);
    const t = doc?.themeColors || {};
    return {
        primary: parseHexColor(t.primary, 0x7b2cbf),
        accent: parseHexColor(t.accent, 0x9d4edd),
        warn: parseHexColor(t.warn, 0xff6b6b),
        alert: parseHexColor(t.alert, 0xfff176),
        success: parseHexColor(t.success, 0x2ecc71)
    };
}

function resolveColor(colorOrKey, theme) {
    if (colorOrKey && typeof colorOrKey === "string") {
        if (theme[colorOrKey] !== undefined) return theme[colorOrKey];
        return parseHexColor(colorOrKey, theme.primary);
    }
    if (typeof colorOrKey === "number") return colorOrKey;
    return theme.primary;
}

async function sendLog(title, description, color = null) {
    const logChannelId = (process.env.LOG_CHANNEL_ID || "").trim();
    if (!logChannelId || !process.env.TOKEN) return;

    const theme = await getThemeColors();
    const resolvedColor = resolveColor(color, theme);

    const nowTs = Math.floor(Date.now() / 1000);
    const embed = new EmbedBuilder()
        .setColor(resolvedColor)
        .setTitle(title)
        .setDescription(`${description}\n\n🕒 <t:${nowTs}:F> (<t:${nowTs}:R>)`)
        .setFooter({ text: "Elfaklhany Gang • Web Dashboard" })
        .setTimestamp();

    await rest
        .post(Routes.channelMessages(logChannelId), {
            body: { embeds: [embed.toJSON()] }
        })
        .catch(() => null);
}

function parseMentions(mentionStr) {
    if (!mentionStr || typeof mentionStr !== "string") return [];
    return mentionStr
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t === "@everyone" || t === "@here" || /^<@!?\d+>$|^<@&\d+>$/.test(t));
}

function buildRichEmbed(cleanText, options = {}, theme = { primary: 0x7b2cbf }) {
    const {
        author = null,
        title = null,
        footer = null,
        imageUrl = null,
        thumbnailUrl = null,
        color = null
    } = options;

    const embed = new EmbedBuilder()
        .setColor(resolveColor(color, theme))
        .setDescription(cleanText || " ")
        .setFooter({ text: (footer && String(footer).trim()) || "Elfaklhany Gang" })
        .setTimestamp();

    if (author && String(author).trim()) embed.setAuthor({ name: String(author).trim() });
    if (title && String(title).trim()) embed.setTitle(String(title).trim());
    if (imageUrl && /^https?:\/\/\S+/i.test(imageUrl.trim())) embed.setImage(imageUrl.trim());
    if (thumbnailUrl && /^https?:\/\/\S+/i.test(thumbnailUrl.trim())) embed.setThumbnail(thumbnailUrl.trim());

    return embed;
}

async function sendChannelMessage(channelId, content, options = {}) {
    const {
        author = null,
        title = null,
        footer = null,
        imageUrl = null,
        thumbnailUrl = null,
        color = null,
        mention = null,
        style = "normal"
    } = options;

    let cleanText = String(content || "").replace(/\\n/g, "\n").trim();
    const mentions = parseMentions(mention);

    if (style === "embed") {
        if (!mentions.includes("@everyone") && /(^|\s)@everyone(\s|$)/.test(cleanText)) {
            mentions.push("@everyone");
            cleanText = cleanText.replace(/(^|\s)@everyone(\s|$)/g, " ").trim();
        }
        if (!mentions.includes("@here") && /(^|\s)@here(\s|$)/.test(cleanText)) {
            mentions.push("@here");
            cleanText = cleanText.replace(/(^|\s)@here(\s|$)/g, " ").trim();
        }

        const theme = await getThemeColors();
        const embed = buildRichEmbed(cleanText, { author, title, footer, imageUrl, thumbnailUrl, color }, theme);

        return rest.post(Routes.channelMessages(channelId), {
            body: {
                ...(mentions.length ? { content: mentions.join(" ") } : {}),
                embeds: [embed.toJSON()],
                allowed_mentions: { parse: ["everyone", "users", "roles"] }
            }
        });
    }

    const lines = [];
    if (title) lines.push(`## ${title}`);
    if (cleanText) lines.push(cleanText);
    if (imageUrl && /^https?:\/\/\S+/i.test(imageUrl)) lines.push(imageUrl.trim());
    if (mentions.length) lines.push(mentions.join(" "));

    return rest.post(Routes.channelMessages(channelId), {
        body: {
            content: lines.join("\n").slice(0, 2000) || " ",
            allowed_mentions: { parse: ["everyone", "users", "roles"] }
        }
    });
}

async function sendDirectMessage(userId, content, options = {}) {
    const {
        style = "normal",
        author = null,
        title = null,
        footer = null,
        imageUrl = null,
        thumbnailUrl = null,
        color = null
    } = options;

    const cleanText = String(content || "").replace(/\\n/g, "\n").trim();

    let body;
    if (style === "embed") {
        const theme = await getThemeColors();
        const embed = buildRichEmbed(cleanText, { author, title, footer, imageUrl, thumbnailUrl, color }, theme);
        body = { embeds: [embed.toJSON()] };
    } else {
        const lines = [];
        if (title) lines.push(`## ${title}`);
        if (cleanText) lines.push(cleanText);
        if (imageUrl && /^https?:\/\/\S+/i.test(imageUrl)) lines.push(imageUrl.trim());
        body = { content: lines.join("\n").slice(0, 2000) || " " };
    }

    try {
        const dmChannel = await rest.post(Routes.userChannels(), {
            body: { recipient_id: userId }
        });
        await rest.post(Routes.channelMessages(dmChannel.id), { body });
        return { delivered: true, viaFallback: false };
    } catch {
        const fallbackId = (process.env.DM_FALLBACK_CHANNEL_ID || "").trim();
        if (!fallbackId) return { delivered: false, viaFallback: false };

        const fallbackBody = style === "embed"
            ? {
                content: `⚠️ <@${userId}> الرسايل الخاصة عندك مقفولة، فبنبعتلك الرسالة هنا:`,
                embeds: body.embeds,
                allowed_mentions: { users: [userId] }
            }
            : {
                content: `⚠️ <@${userId}> الرسايل الخاصة عندك مقفولة، فبنبعتلك الرسالة هنا:\n${body.content}`.slice(0, 2000),
                allowed_mentions: { users: [userId] }
            };

        await rest
            .post(Routes.channelMessages(fallbackId), { body: fallbackBody })
            .catch(() => null);
        return { delivered: true, viaFallback: true };
    }
}

async function fetchGuildChannels() {
    if (!GUILD_ID || !process.env.TOKEN) return [];
    const channels = await rest.get(Routes.guildChannels(GUILD_ID));
    return Array.isArray(channels) ? channels.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)) : [];
}

async function fetchGuildRoles() {
    if (!GUILD_ID || !process.env.TOKEN) return [];
    const roles = await rest.get(Routes.guildRoles(GUILD_ID));
    return Array.isArray(roles)
        ? roles.filter((r) => r.id !== GUILD_ID && !r.managed).sort((a, b) => b.position - a.position)
        : [];
}

async function fetchGuildMembers(limit = 1000) {
    if (!GUILD_ID || !process.env.TOKEN) return [];
    const members = await rest.get(`${Routes.guildMembers(GUILD_ID)}?limit=${limit}`);
    return Array.isArray(members) ? members.filter((m) => !m.user?.bot) : [];
}

async function fetchGuildMember(userId) {
    if (!GUILD_ID || !process.env.TOKEN) return null;
    return rest.get(Routes.guildMember(GUILD_ID, userId)).catch(() => null);
}

async function addMemberRole(userId, roleId) {
    return rest.put(Routes.guildMemberRole(GUILD_ID, userId, roleId));
}

async function removeMemberRole(userId, roleId) {
    return rest.delete(Routes.guildMemberRole(GUILD_ID, userId, roleId));
}

async function applyWarnRole(userId, targetLevel) {
    const roleIds = getWarnRoleIds();
    const member = await fetchGuildMember(userId);
    if (!member) return;

    const currentRoles = member.roles || [];
    const desiredRoleId = targetLevel >= 1 && targetLevel <= 3 ? roleIds[targetLevel - 1] : null;

    for (const rId of roleIds) {
        if (rId && rId !== desiredRoleId && currentRoles.includes(rId)) {
            await removeMemberRole(userId, rId).catch(() => null);
        }
    }
    if (desiredRoleId && !currentRoles.includes(desiredRoleId)) {
        await addMemberRole(userId, desiredRoleId).catch(() => null);
    }
}

async function applyLeaveRole(userId, give = true) {
    const leaveRoleId = (process.env.LEAVE_ROLE_ID || "").trim();
    if (!leaveRoleId) return;
    if (give) {
        await addMemberRole(userId, leaveRoleId).catch(() => null);
    } else {
        await removeMemberRole(userId, leaveRoleId).catch(() => null);
    }
}

// =====================================================
// تحديث فورمي التاسكات والتحديد في الديسكورد
// =====================================================

async function refreshTaskFormsInDiscord() {
    const statusState = await FormState.findOne({ key: TASK_FORM_KEY }).lean();
    const selState = await FormState.findOne({ key: TASK_SELECTION_KEY }).lean();
    const channelId = statusState?.channelId || (process.env.TASK_FORM_CHANNEL_ID || "").trim();
    if (!channelId || !process.env.TOKEN) return { updated: false };

    const [members, selection, theme] = await Promise.all([
        TaskMember.find({}).sort({ warnLevel: -1, username: 1 }).lean(),
        TaskSelection.findOne({ key: "active_selection" }).lean(),
        getThemeColors()
    ]);

    const selectedIds = selection?.userIds || [];
    const membersMap = new Map(members.map((m) => [m.userId, m]));

    // 1) فورم الحالة الأول
    const cleanCount = members.filter((m) => (m.warnLevel || 0) === 0).length;
    const warnedCount = members.filter((m) => (m.warnLevel || 0) > 0 && (m.warnLevel || 0) < 3).length;
    const invCount = members.filter((m) => (m.warnLevel || 0) >= 3).length;

    const statusEmbed = new EmbedBuilder()
        .setColor(theme.primary)
        .setTitle("📋 حالة أعضاء العصابة والورنات")
        .setDescription(
            "عرض حالة أعضاء العصابة ومستوى الورنات (3 مستويات).\n" +
            "يتم تحديث مستوى الورن تلقائيًا عند التعديل أو إزالة الرول.\n\n" +
            `👥 **الإجمالي:** ${members.length} | ✅ **سليم:** ${cleanCount} | ⚠️ **بـ ورن:** ${warnedCount} | 🔴 **تحت التحقيق:** ${invCount}`
        )
        .setFooter({ text: "Elfaklhany Gang" })
        .setTimestamp();

    if (!members.length) {
        statusEmbed.addFields({ name: "📋 قائمة الأعضاء", value: "لا يوجد أعضاء مسجلين حاليًا.", inline: false });
    } else {
        const lines = members.map((m) => {
            const lvl = Math.max(0, Math.min(3, Number(m.warnLevel || 0)));
            if (lvl >= 3) return `• ~~<@${m.userId}>~~ — 🔴 **تحت التحقيق** (ورن 3/3)`;
            if (lvl === 2) return `• <@${m.userId}> — 🚨 **ورن 2/3**`;
            if (lvl === 1) return `• <@${m.userId}> — ⚠️ **ورن 1/3**`;
            return `• <@${m.userId}> — ✅ سليم`;
        });
        const chunks = [];
        let cur = "";
        for (const l of lines) {
            if (cur.length + l.length + 1 > 1000) {
                chunks.push(cur);
                cur = l;
            } else cur = cur ? `${cur}\n${l}` : l;
        }
        if (cur) chunks.push(cur);
        chunks.slice(0, 20).forEach((c, idx) =>
            statusEmbed.addFields({ name: idx === 0 ? "📋 قائمة الأعضاء" : `📋 قائمة الأعضاء (${idx + 1})`, value: c, inline: false })
        );
    }

    const statusRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("task_form_add_member").setLabel("إضافة عضو").setEmoji("➕").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("task_form_remove_member").setLabel("إزالة عضو").setEmoji("➖").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("task_form_clear_all_warns").setLabel("تصفية جميع الورنات").setEmoji("🧹").setStyle(ButtonStyle.Secondary)
    );

    if (statusState?.messageId) {
        const edited = await rest
            .patch(Routes.channelMessage(channelId, statusState.messageId), {
                body: { embeds: [statusEmbed.toJSON()], components: [statusRow.toJSON()] }
            })
            .catch(() => null);
        if (!edited) {
            const sentStatus = await rest.post(Routes.channelMessages(channelId), {
                body: { embeds: [statusEmbed.toJSON()], components: [statusRow.toJSON()] }
            });
            await FormState.findOneAndUpdate(
                { key: TASK_FORM_KEY },
                { key: TASK_FORM_KEY, channelId, messageId: sentStatus.id, guildId: GUILD_ID },
                { upsert: true }
            );
        }
    } else {
        const sentStatus = await rest.post(Routes.channelMessages(channelId), {
            body: { embeds: [statusEmbed.toJSON()], components: [statusRow.toJSON()] }
        });
        await FormState.findOneAndUpdate(
            { key: TASK_FORM_KEY },
            { key: TASK_FORM_KEY, channelId, messageId: sentStatus.id, guildId: GUILD_ID },
            { upsert: true }
        );
    }

    // 2) فورم التحديد الثاني
    const selEmbed = new EmbedBuilder()
        .setColor(theme.primary)
        .setTitle("🎯 فورم التحديد والورنات والتحذيرات")
        .setDescription(
            "حدد الأعضاء المطلوبين من الفورم الأول، ثم أرسل لهم تحذيرًا أو ورنًا.\n" +
            "يستمر التحديد مشتركًا بين الإداريين لمدة **12 ساعة** من آخر تعديل، ويُمسح تلقائيًا بعد الإرسال."
        )
        .setFooter({ text: "Elfaklhany Gang" })
        .setTimestamp();

    if (!selectedIds.length) {
        selEmbed.addFields({ name: "🎯 الأعضاء المحددين حاليًا (0)", value: "لا يوجد أعضاء محددين حاليًا.", inline: false });
    } else {
        const lines = selectedIds.map((uid) => {
            const doc = membersMap.get(uid);
            return `• <@${uid}> (الورن الحالي: **${doc ? doc.warnLevel : 0}/3**)`;
        });
        selEmbed.addFields({
            name: `🎯 الأعضاء المحددين حاليًا (${selectedIds.length})`,
            value: lines.join("\n").slice(0, 950),
            inline: false
        });
    }

    const selRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("task_form_select_members").setLabel("تحديد عضو").setEmoji("🎯").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("task_form_unselect_members").setLabel("إزالة من التحديد").setEmoji("➖").setStyle(ButtonStyle.Secondary).setDisabled(!selectedIds.length),
        new ButtonBuilder().setCustomId("task_selection_clear_warns").setLabel("تصفية جميع الورنات").setEmoji("🧹").setStyle(ButtonStyle.Success).setDisabled(!selectedIds.length),
        new ButtonBuilder().setCustomId("task_form_send_alert").setLabel("إرسال تحذير").setEmoji("🔔").setStyle(ButtonStyle.Primary).setDisabled(!selectedIds.length),
        new ButtonBuilder().setCustomId("task_form_give_warn").setLabel("إعطاء ورن").setEmoji("⚠️").setStyle(ButtonStyle.Danger).setDisabled(!selectedIds.length)
    );

    if (selState?.messageId) {
        const edited = await rest
            .patch(Routes.channelMessage(channelId, selState.messageId), {
                body: { embeds: [selEmbed.toJSON()], components: [selRow.toJSON()] }
            })
            .catch(() => null);
        if (!edited) {
            const sentSel = await rest.post(Routes.channelMessages(channelId), {
                body: { embeds: [selEmbed.toJSON()], components: [selRow.toJSON()] }
            });
            await FormState.findOneAndUpdate(
                { key: TASK_SELECTION_KEY },
                { key: TASK_SELECTION_KEY, channelId, messageId: sentSel.id, guildId: GUILD_ID },
                { upsert: true }
            );
        }
    } else {
        const sentSel = await rest.post(Routes.channelMessages(channelId), {
            body: { embeds: [selEmbed.toJSON()], components: [selRow.toJSON()] }
        });
        await FormState.findOneAndUpdate(
            { key: TASK_SELECTION_KEY },
            { key: TASK_SELECTION_KEY, channelId, messageId: sentSel.id, guildId: GUILD_ID },
            { upsert: true }
        );
    }

    return { updated: true, channelId };
}

// =====================================================
// قفل / فتح الفويسات عبر REST
// =====================================================

async function lockVoiceChannel(channelId, adminLabel = "Web Dashboard") {
    const channel = await rest.get(Routes.channel(channelId));
    const overwrites = channel.permission_overwrites || [];
    const everyoneOw = overwrites.find((o) => o.id === GUILD_ID);
    const connectBit = BigInt(PermissionFlagsBits.Connect);
    const viewBit = BigInt(PermissionFlagsBits.ViewChannel);

    let prevEveryoneConnect = null;
    if (everyoneOw) {
        if ((BigInt(everyoneOw.allow) & connectBit) !== 0n) prevEveryoneConnect = true;
        else if ((BigInt(everyoneOw.deny) & connectBit) !== 0n) prevEveryoneConnect = false;
    }

    const newEveryoneAllow = everyoneOw ? (BigInt(everyoneOw.allow) & ~connectBit).toString() : "0";
    const newEveryoneDeny = everyoneOw ? (BigInt(everyoneOw.deny) | connectBit).toString() : connectBit.toString();

    await rest
        .put(Routes.channelPermission(channelId, GUILD_ID), {
            body: { type: 0, allow: newEveryoneAllow, deny: newEveryoneDeny }
        })
        .catch((err) => {
            throw new Error(`تعذر قفل الفويس في ديسكورد (${err.message}). تأكد أن البوت يملك صلاحية Manage Channels.`);
        });

    const prevRoleConnects = [];
    const roles = await fetchGuildRoles();
    const roleMap = new Map(roles.map((r) => [r.id, r]));

    for (const ow of overwrites) {
        if (ow.type !== 0 || ow.id === GUILD_ID) continue;
        if ((BigInt(ow.allow) & connectBit) === 0n) continue;
        if (!roleMap.has(ow.id)) continue;

        const rAllow = (BigInt(ow.allow) & ~connectBit).toString();
        const rDeny = (BigInt(ow.deny) | connectBit).toString();
        await rest
            .put(Routes.channelPermission(channelId, ow.id), {
                body: { type: 0, allow: rAllow, deny: rDeny }
            })
            .then(() => prevRoleConnects.push({ targetId: ow.id, prevConnect: true }))
            .catch(() => null);
    }

    const cfg = await BotConfig.findOne({ key: "main" }).lean();
    for (const rId of cfg?.voiceViewRoleIds || []) {
        const existing = overwrites.find((o) => o.id === rId);
        const allow = existing ? (BigInt(existing.allow) | viewBit).toString() : viewBit.toString();
        const deny = existing ? (BigInt(existing.deny) & ~viewBit).toString() : "0";
        await rest
            .put(Routes.channelPermission(channelId, rId), {
                body: { type: 0, allow, deny }
            })
            .catch(() => null);
    }

    await LockedVoiceChannel.findOneAndUpdate(
        { channelId },
        {
            channelId,
            guildId: GUILD_ID,
            channelName: channel.name || "",
            lockedBy: adminLabel,
            prevEveryoneConnect,
            prevRoleConnects,
            lockedAt: new Date()
        },
        { upsert: true, new: true }
    );

    return channel.name;
}

async function unlockVoiceChannel(channelId) {
    const doc = await LockedVoiceChannel.findOne({ channelId }).lean();
    const channel = await rest.get(Routes.channel(channelId)).catch(() => null);

    if (channel) {
        const overwrites = channel.permission_overwrites || [];
        const everyoneOw = overwrites.find((o) => o.id === GUILD_ID);
        const connectBit = BigInt(PermissionFlagsBits.Connect);

        let allow = everyoneOw ? BigInt(everyoneOw.allow) : 0n;
        let deny = everyoneOw ? BigInt(everyoneOw.deny) : 0n;
        deny &= ~connectBit;
        if (doc?.prevEveryoneConnect === true) allow |= connectBit;
        else allow &= ~connectBit;

        await rest.put(Routes.channelPermission(channelId, GUILD_ID), {
            body: { type: 0, allow: allow.toString(), deny: deny.toString() }
        });

        for (const entry of doc?.prevRoleConnects || []) {
            const ow = overwrites.find((o) => o.id === entry.targetId);
            let rAllow = ow ? BigInt(ow.allow) : 0n;
            let rDeny = ow ? BigInt(ow.deny) : 0n;
            rDeny &= ~connectBit;
            if (entry.prevConnect) rAllow |= connectBit;
            await rest
                .put(Routes.channelPermission(channelId, entry.targetId), {
                    body: { type: 0, allow: rAllow.toString(), deny: rDeny.toString() }
                })
                .catch(() => null);
        }
    }

    await LockedVoiceChannel.deleteOne({ channelId });
}

// =====================================================
// الراديو: توليد الصورة وإرسالها + تصفير روم الراديو
// =====================================================

function formatCairoDateTime(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Cairo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true
    }).formatToParts(date);
    const get = (type) => parts.find((p) => p.type === type)?.value || "";
    return `${get("year")}-${get("month")}-${get("day")}  |  ${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()} (Cairo)`;
}

function drawPillBox(ctx, x, y, width, height, text) {
    const radius = height / 2;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();

    const grad = ctx.createLinearGradient(x, y, x, y + height);
    grad.addColorStop(0, "#240B3B");
    grad.addColorStop(1, "#140524");
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#9D4EDD";
    ctx.stroke();

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 28px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(text || "—").slice(0, 22), x + width / 2, y + height / 2 + 1, width - 16);
    ctx.restore();
}

async function publishRadioFromWeb({ radioNumber, password, creatorName, notes = "" }) {
    const radioChannelId = (process.env.RADIO_CHANNEL_ID || "").trim();
    if (!radioChannelId) throw new Error("RADIO_CHANNEL_ID غير محدد في .env");

    const oldInfo = await FormState.findOne({ key: RADIO_INFO_KEY }).lean();
    if (oldInfo?.messageId && oldInfo?.channelId) {
        await rest.delete(Routes.channelMessage(oldInfo.channelId, oldInfo.messageId)).catch(() => null);
    }

    const infoImgPath = path.resolve(__dirname, "assets", "radio_info.jpg");
    const mentionLine = notes ? `@everyone\n### 📝 ملاحظات: ${notes}` : "@everyone";

    let sent;
    if (fs.existsSync(infoImgPath)) {
        const baseImage = await loadImage(infoImgPath);
        const canvas = createCanvas(baseImage.width, baseImage.height);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(baseImage, 0, 0);
        drawPillBox(ctx, 568, 129, 250, 40, radioNumber);
        drawPillBox(ctx, 568, 177, 195, 40, password);
        drawPillBox(ctx, 568, 225, 205, 40, creatorName || "الإدارة");

        ctx.save();
        ctx.fillStyle = "rgba(18, 6, 32, 0.85)";
        ctx.fillRect(420, 316, 440, 22);
        ctx.fillStyle = "#E9D5FF";
        ctx.font = "bold 14px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(formatCairoDateTime(new Date()), 640, 327);
        ctx.restore();

        const buf = canvas.toBuffer("image/png");
        sent = await rest.post(Routes.channelMessages(radioChannelId), {
            body: {
                content: mentionLine,
                allowed_mentions: { parse: ["everyone"] },
                attachments: [{ id: 0, filename: "radio_info.png" }]
            },
            files: [{ name: "radio_info.png", data: buf, contentType: "image/png" }]
        });
    } else {
        sent = await rest.post(Routes.channelMessages(radioChannelId), {
            body: {
                content: `${mentionLine}\n📡 **رقم الراديو:** \`${radioNumber}\` | 🔒 **الباسورد:** \`${password}\``,
                allowed_mentions: { parse: ["everyone"] }
            }
        });
    }

    await FormState.findOneAndUpdate(
        { key: RADIO_INFO_KEY },
        { key: RADIO_INFO_KEY, channelId: radioChannelId, messageId: sent.id, guildId: GUILD_ID },
        { upsert: true }
    );

    // تحديث أزرار فورم الراديو
    const panelState = await FormState.findOne({ key: RADIO_PANEL_KEY }).lean();
    if (panelState?.messageId && panelState?.channelId) {
        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("radio_create").setLabel("إنشاء راديو").setEmoji("➕").setStyle(ButtonStyle.Primary).setDisabled(true),
            new ButtonBuilder().setCustomId("radio_update").setLabel("تحديث الراديو").setEmoji("🔄").setStyle(ButtonStyle.Secondary).setDisabled(false)
        );
        await rest.patch(Routes.channelMessage(panelState.channelId, panelState.messageId), {
            body: { components: [row.toJSON()] }
        }).catch(() => null);
    }

    return sent;
}

async function resetRadioChannelFromWeb() {
    const radioChannelId = (process.env.RADIO_CHANNEL_ID || "").trim();
    if (!radioChannelId) throw new Error("RADIO_CHANNEL_ID غير محدد في .env");

    const deletedCount = await purgeChannelMessages(radioChannelId, { keepLeaveForm: false });
    await FormState.deleteOne({ key: RADIO_INFO_KEY });

    const panelImgPath = path.resolve(__dirname, "assets", "radio_panel.jpg");
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("radio_create").setLabel("إنشاء راديو").setEmoji("➕").setStyle(ButtonStyle.Primary).setDisabled(false),
        new ButtonBuilder().setCustomId("radio_update").setLabel("تحديث الراديو").setEmoji("🔄").setStyle(ButtonStyle.Secondary).setDisabled(true)
    );

    const files = fs.existsSync(panelImgPath)
        ? [{ name: "radio_panel.jpg", data: fs.readFileSync(panelImgPath) }]
        : undefined;

    const sent = await rest.post(Routes.channelMessages(radioChannelId), {
        body: {
            ...(files ? {} : { content: "📡 **لوحة التحكم في الراديو**" }),
            components: [row.toJSON()]
        },
        ...(files ? { files } : {})
    });

    await FormState.findOneAndUpdate(
        { key: RADIO_PANEL_KEY },
        { key: RADIO_PANEL_KEY, channelId: radioChannelId, messageId: sent.id, guildId: GUILD_ID },
        { upsert: true }
    );

    return deletedCount;
}

async function fetchChannelMessages(channelId, limit = 30) {
    const msgs = await rest.get(`${Routes.channelMessages(channelId)}?limit=${limit}`);
    return Array.isArray(msgs) ? msgs : [];
}

async function deleteSpecificMessages(channelId, messageIds = []) {
    let count = 0;
    for (const id of messageIds) {
        await rest.delete(Routes.channelMessage(channelId, id)).then(() => { count++; }).catch(() => null);
    }
    return count;
}

async function purgeChannelMessages(channelId, { keepLeaveForm = false } = {}) {
    let deletedCount = 0;
    let before = null;

    while (true) {
        const qs = before ? `?limit=100&before=${before}` : "?limit=100";
        const fetched = await rest.get(`${Routes.channelMessages(channelId)}${qs}`).catch(() => []);
        if (!Array.isArray(fetched) || !fetched.length) break;

        const targets = fetched.filter((m) => {
            if (!keepLeaveForm) return true;
            const isForm =
                m.pinned ||
                m.embeds?.[0]?.title === LEAVE_PANEL_TITLE ||
                m.attachments?.some((a) => a.filename === "leave_panel.jpg");
            return !isForm;
        });

        const recentIds = targets
            .filter((m) => Date.now() - new Date(m.timestamp).getTime() < 14 * 24 * 60 * 60 * 1000)
            .map((m) => m.id);
        const oldIds = targets
            .filter((m) => Date.now() - new Date(m.timestamp).getTime() >= 14 * 24 * 60 * 60 * 1000)
            .map((m) => m.id);

        if (recentIds.length >= 2) {
            await rest
                .post(Routes.channelBulkDelete(channelId), { body: { messages: recentIds.slice(0, 100) } })
                .then(() => { deletedCount += recentIds.length; })
                .catch(async () => {
                    deletedCount += await deleteSpecificMessages(channelId, recentIds);
                });
        } else if (recentIds.length === 1) {
            deletedCount += await deleteSpecificMessages(channelId, recentIds);
        }

        if (oldIds.length) {
            deletedCount += await deleteSpecificMessages(channelId, oldIds);
        }

        if (fetched.length < 100) break;
        before = fetched[fetched.length - 1].id;
    }

    return deletedCount;
}

async function loadWebCraftingThumb(item) {
    try {
        if (item.imageUrl && typeof item.imageUrl === "string") {
            const url = item.imageUrl.trim();
            if (url.startsWith("data:image/")) {
                const b64 = url.split(",")[1];
                if (b64) return await loadImage(Buffer.from(b64, "base64"));
            }
            if (/^https?:\/\/\S+/i.test(url)) return await loadImage(url);
        }
    } catch {
        // fallback
    }
    const pngPath = path.resolve(__dirname, "public", "crafting", `${item.itemId}.png`);
    const jpgPath = path.resolve(__dirname, "public", "crafting", `${item.itemId}.jpg`);
    const chosen = fs.existsSync(pngPath) ? pngPath : fs.existsSync(jpgPath) ? jpgPath : null;
    if (chosen) return loadImage(chosen).catch(() => null);
    return null;
}

async function renderWebCraftingCatalogBuffer(items = []) {
    const cols = 3;
    const list = items.slice(0, 18);
    const rows = Math.max(1, Math.ceil(list.length / cols));
    const W = 1260;
    const padX = 24;
    const gap = 16;
    const cardW = (W - padX * 2 - gap * (cols - 1)) / cols;
    const cardH = 265;
    const headerH = 88;
    const H = headerH + rows * (cardH + gap) + 34;

    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#110522");
    grad.addColorStop(0.5, "#1d0b3a");
    grad.addColorStop(1, "#0a0314");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(157, 78, 221, 0.55)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(10, 10, W - 20, H - 20, 18);
    ctx.stroke();

    const logoPath = path.resolve(__dirname, "public", "logo.jpg");
    const logoImg = fs.existsSync(logoPath) ? await loadImage(logoPath).catch(() => null) : null;
    ctx.save();
    ctx.beginPath();
    ctx.arc(W - 56, 48, 26, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (logoImg) ctx.drawImage(logoImg, W - 82, 22, 52, 52);
    else { ctx.fillStyle = "#7b2cbf"; ctx.fill(); }
    ctx.restore();

    ctx.textAlign = "right";
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 26px Cairo, Arial, sans-serif";
    ctx.fillText("كتالوج التصنيع الشامل — ELFAKHANY GANG", W - 96, 46);
    ctx.fillStyle = "#c084fc";
    ctx.font = "bold 14px Cairo, Arial, sans-serif";
    ctx.fillText("صورة كل صنف مع إجمالي المواد المطلوبة (الأساسي + المضاف) للكمية 1", W - 96, 70);

    for (let i = 0; i < list.length; i++) {
        const it = list[i];
        const col = cols - 1 - (i % cols);
        const row = Math.floor(i / cols);
        const x = padX + col * (cardW + gap);
        const y = headerH + row * (cardH + gap);

        ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
        ctx.beginPath();
        ctx.roundRect(x, y, cardW, cardH, 14);
        ctx.fill();
        ctx.strokeStyle = "rgba(157, 78, 221, 0.4)";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        const thumb = await loadWebCraftingThumb(it);
        if (thumb) {
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(x + 10, y + 10, cardW - 20, 118, 10);
            ctx.clip();
            ctx.drawImage(thumb, x + 10, y + 10, cardW - 20, 118);
            ctx.restore();
        }

        ctx.textAlign = "right";
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 17px Cairo, Arial, sans-serif";
        ctx.fillText(it.name, x + cardW - 14, y + 150);

        const mats = Array.isArray(it.materials) ? it.materials : [];
        const lines = [];
        for (let mIdx = 0; mIdx < Math.min(6, mats.length); mIdx += 2) {
            const m1 = mats[mIdx];
            const t1 = (Number(m1.qty) || 0) + (Number(m1.added) || 0);
            let txt = `• ${m1.name}: ${t1}`;
            if (mats[mIdx + 1]) {
                const m2 = mats[mIdx + 1];
                const t2 = (Number(m2.qty) || 0) + (Number(m2.added) || 0);
                txt += `   |   • ${m2.name}: ${t2}`;
            }
            lines.push(txt);
        }
        if (mats.length > 6) {
            lines.push(`+ ${mats.length - 6} مواد أخرى (اختر من القائمة للتفاصيل)`);
        }

        ctx.fillStyle = "#cbd5e1";
        ctx.font = "13px Cairo, Arial, sans-serif";
        lines.forEach((ln, li) => {
            ctx.fillText(ln, x + cardW - 14, y + 174 + li * 21);
        });
    }

    ctx.textAlign = "center";
    ctx.fillStyle = "#94a3b8";
    ctx.font = "13px Cairo, Arial, sans-serif";
    ctx.fillText("اختر أي صنف من القائمة بالأسفل لحساب كميات أكبر (2x / 5x / 10x...)", W / 2, H - 14);

    return canvas.toBuffer("image/png");
}

async function renderWebCraftingBannerBuffer(items = []) {
    const W = 960;
    const H = 600;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");

    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#120624");
    grad.addColorStop(0.5, "#1f0c3d");
    grad.addColorStop(1, "#0b0416");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(157, 78, 221, 0.65)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(10, 10, W - 20, H - 20, 18);
    ctx.stroke();

    const logoPath = path.resolve(__dirname, "public", "logo.jpg");
    const logoImg = fs.existsSync(logoPath) ? await loadImage(logoPath).catch(() => null) : null;
    ctx.save();
    ctx.beginPath();
    ctx.arc(W - 64, 58, 32, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (logoImg) ctx.drawImage(logoImg, W - 96, 26, 64, 64);
    else { ctx.fillStyle = "#7b2cbf"; ctx.fill(); }
    ctx.restore();
    ctx.strokeStyle = "#c084fc";
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(W - 64, 58, 32, 0, Math.PI * 2); ctx.stroke();

    ctx.textAlign = "right";
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 28px Cairo, Arial, sans-serif";
    ctx.fillText("طاولة تصنيع العصابة — ELFAKHANY GANG", W - 110, 54);
    ctx.fillStyle = "#c084fc";
    ctx.font = "bold 14px Cairo, Arial, sans-serif";
    ctx.fillText("اختر السلاح أو الأداة من القائمة بالأسفل لعرض الصورة والمواد والمجموع النهائي", W - 110, 80);

    ctx.fillStyle = "rgba(123, 44, 191, 0.45)";
    ctx.beginPath(); ctx.roundRect(28, 36, 150, 38, 12); ctx.fill();
    ctx.strokeStyle = "rgba(192, 132, 252, 0.5)";
    ctx.lineWidth = 1.5; ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = "#f3e8ff";
    ctx.font = "bold 14px Cairo, Arial, sans-serif";
    ctx.fillText(`${items.length} صنف متاح`, 103, 60);

    const showItems = items.slice(0, 15);
    const cols = 5;
    const padX = 28;
    const gap = 12;
    const cardW = (W - padX * 2 - gap * (cols - 1)) / cols;
    const cardH = 136;
    const startY = 110;

    for (let i = 0; i < showItems.length; i++) {
        const it = showItems[i];
        const col = cols - 1 - (i % cols);
        const row = Math.floor(i / cols);
        const x = padX + col * (cardW + gap);
        const y = startY + row * (cardH + gap);

        ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
        ctx.beginPath(); ctx.roundRect(x, y, cardW, cardH, 12); ctx.fill();
        ctx.strokeStyle = "rgba(157, 78, 221, 0.35)";
        ctx.lineWidth = 1.2; ctx.stroke();

        const thumb = await loadWebCraftingThumb(it);
        if (thumb) {
            ctx.save();
            ctx.beginPath(); ctx.roundRect(x + 8, y + 8, cardW - 16, 86, 8); ctx.clip();
            ctx.drawImage(thumb, x + 8, y + 8, cardW - 16, 86);
            ctx.restore();
        }

        ctx.textAlign = "center";
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 12px Cairo, Arial, sans-serif";
        const shortName = it.name.length > 18 ? it.name.slice(0, 17) + "…" : it.name;
        ctx.fillText(shortName, x + cardW / 2, y + 114);
        ctx.fillStyle = "#a78bfa";
        ctx.font = "11px Cairo, Arial, sans-serif";
        ctx.fillText(`${it.materials?.length || 0} مواد`, x + cardW / 2, y + 130);
    }

    ctx.textAlign = "center";
    ctx.fillStyle = "#94a3b8";
    ctx.font = "13px Cairo, Arial, sans-serif";
    ctx.fillText("🔄 يتم تحديث اللوحة والكميات تلقائيًا عند التعديل من لوحة التحكم", W / 2, H - 22);
    return canvas.toBuffer("image/png");
}

async function refreshCraftingFormInDiscord() {
    const channelId = (process.env.CRAFTING_CHANNEL_ID || "1583541134624428083").trim();
    if (!channelId || !process.env.TOKEN) return { updated: false };

    const [items, existing] = await Promise.all([
        CraftingItem.find({}).sort({ sortOrder: 1, name: 1 }).lean(),
        FormState.findOne({ key: "crafting_bench_form" }).lean()
    ]);

    if (!items.length) return { updated: false };

    const CAT_LABELS = { weapons: "🔫 أسلحة وذخيرة", tools: "🧰 أدوات وصناديق", medical: "🩹 طبي" };
    const menu = new StringSelectMenuBuilder()
        .setCustomId("crafting_select_item")
        .setPlaceholder("🔫 اختر السلاح أو الأداة لحساب الكمية والتفاصيل...")
        .addOptions(
            items.slice(0, 25).map((it) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel(it.name.slice(0, 100))
                    .setValue(it.itemId)
                    .setDescription(CAT_LABELS[it.category] || it.category)
            )
        );

    const catRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("crafting_cat_weapons").setLabel("🔫 أسلحة وذخيرة").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId("crafting_cat_tools").setLabel("🧰 أدوات وصناديق").setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId("crafting_cat_medical").setLabel("🩹 طبي").setStyle(ButtonStyle.Success)
    );

    const components = [new ActionRowBuilder().addComponents(menu).toJSON(), catRow.toJSON()];

    if (existing?.channelId === channelId && existing?.messageId) {
        const currentMsg = await rest.get(Routes.channelMessage(channelId, existing.messageId)).catch(() => null);
        if (currentMsg) {
            const hasBanner = currentMsg.attachments?.some((a) => a.filename === "crafting_banner.jpg");
            if (hasBanner) {
                const edited = await rest
                    .patch(Routes.channelMessage(channelId, existing.messageId), {
                        body: { content: "", embeds: [], components }
                    })
                    .catch(() => null);
                if (edited) return { updated: true, messageId: existing.messageId };
            }
        }
    }

    const bannerPath = path.resolve(__dirname, "public", "crafting", "banner.jpg");
    const files = fs.existsSync(bannerPath)
        ? [{ name: "crafting_banner.jpg", data: fs.readFileSync(bannerPath) }]
        : [];
    const body = { content: "", embeds: [], attachments: [], components };

    if (existing?.channelId === channelId && existing?.messageId) {
        const edited = await rest
            .patch(Routes.channelMessage(channelId, existing.messageId), { body, files })
            .catch(() => null);
        if (edited) return { updated: true, messageId: existing.messageId };
    }

    const sent = await rest.post(Routes.channelMessages(channelId), { body, files }).catch(() => null);
    if (sent?.id) {
        await FormState.findOneAndUpdate(
            { key: "crafting_bench_form" },
            { key: "crafting_bench_form", channelId, messageId: sent.id, guildId: GUILD_ID },
            { upsert: true }
        );
        return { updated: true, messageId: sent.id };
    }
    return { updated: false };
}

async function refreshLaundryFormInDiscord(channelIdOverride = null) {
    const channelId = (channelIdOverride || process.env.LAUNDRY_CHANNEL_ID || "1583541134624428083").trim();
    if (!channelId || !process.env.TOKEN) return { updated: false, reason: "no_channel" };

    // الحفاظ على الترتيب: فورم التصنيع أولاً ثم فورم الغسيل
    const craftingChannelId = (process.env.CRAFTING_CHANNEL_ID || "1583541134624428083").trim();
    if (channelId === craftingChannelId) {
        const craftState = await FormState.findOne({ key: "crafting_bench_form" }).lean();
        if (!craftState?.messageId) {
            await refreshCraftingFormInDiscord().catch(() => null);
        }
    }

    const [config, existing] = await Promise.all([
        LaundryConfig.findOne({ key: "main" }).lean(),
        FormState.findOne({ key: "laundry_panel_form" }).lean()
    ]);

    const tiers = Array.isArray(config?.tiers) && config.tiers.length
        ? config.tiers
        : [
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
          ];

    const isOpen = config?.isOpen !== false;
    const statusNote = String(config?.statusNote || "").trim();
    const statusLine = isOpen
        ? `🟢 **حالة الغسيل:** متاح ومفتوح الآن${statusNote ? ` — ${statusNote}` : ""}`
        : `🔴 **حالة الغسيل:** مغلق حاليًا${statusNote ? ` — ${statusNote}` : ""}`;

    const styleMap = {
        primary: ButtonStyle.Primary,
        secondary: ButtonStyle.Secondary,
        success: ButtonStyle.Success,
        danger: ButtonStyle.Danger
    };

    const row = new ActionRowBuilder().addComponents(
        tiers.slice(0, 5).map((t, idx) =>
            new ButtonBuilder()
                .setCustomId(`laundry_open_${t.tierId}`)
                .setLabel(`🧼 ${t.label}`.slice(0, 80))
                .setStyle(isOpen ? (styleMap[t.buttonStyle] || (idx === 0 ? ButtonStyle.Primary : ButtonStyle.Secondary)) : ButtonStyle.Danger)
                .setDisabled(!isOpen)
        )
    );

    const components = [row.toJSON()];

    if (existing?.channelId === channelId && existing?.messageId) {
        const currentMsg = await rest.get(Routes.channelMessage(channelId, existing.messageId)).catch(() => null);
        if (currentMsg) {
            const hasBanner = currentMsg.attachments?.some((a) => a.filename === "laundry_banner.jpg");
            if (hasBanner) {
                const edited = await rest
                    .patch(Routes.channelMessage(channelId, existing.messageId), {
                        body: { content: statusLine, embeds: [], components }
                    })
                    .catch(() => null);
                if (edited) return { updated: true, messageId: existing.messageId };
            }
        }
    }

    const bannerPath = path.resolve(__dirname, "public", "laundry", "banner.jpg");
    const files = fs.existsSync(bannerPath)
        ? [{ name: "laundry_banner.jpg", data: fs.readFileSync(bannerPath) }]
        : [];
    const body = { content: statusLine, embeds: [], attachments: [], components };

    if (existing?.channelId === channelId && existing?.messageId) {
        const edited = await rest
            .patch(Routes.channelMessage(channelId, existing.messageId), { body, files })
            .catch(() => null);
        if (edited) return { updated: true, messageId: existing.messageId };
    }

    const sent = await rest.post(Routes.channelMessages(channelId), { body, files }).catch(() => null);
    if (sent?.id) {
        await FormState.findOneAndUpdate(
            { key: "laundry_panel_form" },
            { key: "laundry_panel_form", channelId, messageId: sent.id, guildId: GUILD_ID },
            { upsert: true }
        );
        return { updated: true, messageId: sent.id };
    }
    return { updated: false };
}

module.exports = {
    getWarnRoleIds,
    getFakhanyRoleIds,
    sendLog,
    sendChannelMessage,
    sendDirectMessage,
    fetchGuildChannels,
    fetchGuildRoles,
    fetchGuildMembers,
    fetchGuildMember,
    addMemberRole,
    removeMemberRole,
    applyWarnRole,
    applyLeaveRole,
    refreshTaskFormsInDiscord,
    lockVoiceChannel,
    unlockVoiceChannel,
    publishRadioFromWeb,
    resetRadioChannelFromWeb,
    fetchChannelMessages,
    deleteSpecificMessages,
    purgeChannelMessages,
    refreshCraftingFormInDiscord,
    refreshLaundryFormInDiscord
};
