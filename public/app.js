const TOKEN_KEY = "elfaklhany_web_token";

const RANK_LABELS = {
    owner: "👑 Owner",
    co_owner: "🛡️ Co-Owner",
    leave_manager: "🏖️ مسئول الإجازات",
    supervisor: "⭐ مشرف عام",
    laundry_manager: "🧼 مسئول غسيل",
    writer: "✍️ كتابة فقط"
};

const DEFAULT_THEME = {
    primary: "#7b2cbf",
    accent: "#9d4edd",
    background: "#0b0614",
    panel: "#140c24",
    alert: "#fff176",
    warn: "#ff6b6b",
    success: "#2ecc71"
};

const THEME_PRESETS = {
    purple: { primary: "#7b2cbf", accent: "#9d4edd", background: "#0b0614", panel: "#140c24", alert: "#fff176", warn: "#ff6b6b", success: "#2ecc71" },
    blue: { primary: "#2563eb", accent: "#60a5fa", background: "#070b14", panel: "#0f172a", alert: "#fde047", warn: "#f87171", success: "#34d399" },
    crimson: { primary: "#dc2626", accent: "#f87171", background: "#120608", panel: "#1f0c10", alert: "#fbbf24", warn: "#ef4444", success: "#22c55e" },
    gold: { primary: "#d97706", accent: "#fbbf24", background: "#110d05", panel: "#1c160a", alert: "#fde047", warn: "#ef4444", success: "#22c55e" },
    emerald: { primary: "#059669", accent: "#34d399", background: "#04100c", panel: "#091c15", alert: "#fde047", warn: "#f87171", success: "#10b981" }
};

let allMembers = [];
let allLeaves = [];
let allLogs = {};
let currentConfig = {};
let currentUser = null;
let pendingOtpUserId = null;
let discordMeta = { channels: [], roles: [], members: [] };
let selectedIds = new Set();
let pendingActionType = null;
let currentRoleMemberId = null;

function getToken() {
    return localStorage.getItem(TOKEN_KEY);
}

function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    setTimeout(() => el.classList.add("hidden"), 3800);
}

async function api(url, options = {}) {
    const token = getToken();
    const res = await fetch(url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(options.headers || {})
        }
    });

    if (res.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        showLogin();
        throw new Error("انتهت الجلسة — سجل دخول مرة أخرى.");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "حدث خطأ غير متوقع");
    return data;
}

function showLogin() {
    document.getElementById("login-screen").classList.remove("hidden");
    document.getElementById("dashboard-screen").classList.add("hidden");
}

function showDashboard() {
    document.getElementById("login-screen").classList.add("hidden");
    document.getElementById("dashboard-screen").classList.remove("hidden");
}

function formatDate(d) {
    if (!d) return "—";
    return new Date(d).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" });
}

function escapeHtml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

function resolveMemberName(userId, fallback = "") {
    if (!userId) return "—";
    const gm = (discordMeta.members || []).find((m) => m.userId === userId);
    if (gm) return gm.displayName || gm.username;
    return fallback || userId;
}

function applyThemeColors(theme = {}) {
    const t = { ...DEFAULT_THEME, ...(theme || {}) };
    const root = document.documentElement;
    root.style.setProperty("--purple", t.primary);
    root.style.setProperty("--purple-bright", t.accent);
    root.style.setProperty("--violet-bright", t.accent);
    root.style.setProperty("--bg", t.background);
    root.style.setProperty("--panel", t.panel);
    root.style.setProperty("--yellow", t.alert);
    root.style.setProperty("--red", t.warn);
    root.style.setProperty("--green", t.success);
    document.body.style.background = `radial-gradient(circle at top right, ${t.primary}33 0%, ${t.background} 55%)`;

    const keys = ["primary", "accent", "background", "panel", "alert", "warn", "success"];
    for (const k of keys) {
        const clr = document.getElementById(`clr-${k}`);
        const hex = document.getElementById(`hex-${k}`);
        if (clr) clr.value = t[k];
        if (hex) hex.value = t[k];
    }

    const preview = document.getElementById("theme-live-preview");
    if (preview) {
        preview.style.borderRightColor = t.primary;
    }
}

window.applyThemePreset = (name) => {
    const preset = THEME_PRESETS[name];
    if (!preset) return;
    applyThemeColors(preset);
    showToast("🎨 تم تطبيق القالب — اضغط حفظ وتطبيق الألوان لتثبيته");
};

function applyRolePermissionsUI(user) {
    currentUser = user || null;
    const perms = user?.perms || {};
    const card = document.getElementById("admin-user-card");
    if (card && user) {
        card.classList.remove("hidden");
        document.getElementById("sidebar-user-avatar").src = user.avatarUrl || "/logo.jpg";
        document.getElementById("sidebar-user-name").textContent = user.displayName || user.userId;
        document.getElementById("sidebar-user-rank").textContent = perms.rankLabel || "إداري";
    }

    const tabAllowed = {
        overview: true,
        tasks: Boolean(perms.canManageWarns),
        leaves: Boolean(perms.canManageLeaves),
        voices: Boolean(perms.canManageVoices),
        radio: Boolean(perms.canManageWarns),
        crafting: Boolean(perms.canManageWarns),
        laundry: Boolean(perms.canManageLaundry),
        messaging: Boolean(perms.canSendMessages),
        roles: Boolean(perms.canManageMemberRoles),
        permissions: Boolean(perms.canConfigureRoles),
        theme: Boolean(perms.canConfigureRoles),
        logs: Boolean(perms.canManageWarns || perms.canManageLeaves)
    };

    document.querySelectorAll(".nav-btn").forEach((btn) => {
        const tab = btn.dataset.tab;
        btn.classList.toggle("hidden", !tabAllowed[tab]);
    });

    const resetBtn = document.querySelector("button[onclick='fullBotReset()']");
    if (resetBtn) resetBtn.classList.toggle("hidden", !perms.canFullReset);

    const activeBtn = document.querySelector(".nav-btn.active");
    if (activeBtn && activeBtn.classList.contains("hidden")) {
        document.querySelector(".nav-btn[data-tab='overview']")?.click();
    }
}

async function loadAllData() {
    const [overview, membersRes, leavesRes, configRes, logsRes, metaRes, idsRes] = await Promise.all([
        api("/api/overview"),
        api("/api/members"),
        api("/api/leaves"),
        api("/api/config"),
        api("/api/logs"),
        api("/api/discord/meta").catch(() => ({ channels: [], roles: [], members: [] })),
        api("/api/system-ids").catch(() => ({ ids: {} }))
    ]);

    discordMeta = metaRes || { channels: [], roles: [], members: [] };
    renderOverview(overview);

    allMembers = membersRes.members || [];
    if (!selectedIds.size && Array.isArray(membersRes.selectedIds)) {
        selectedIds = new Set(membersRes.selectedIds);
    }
    renderMembers();

    allLeaves = leavesRes.leaves || [];
    renderLeaves();

    currentConfig = configRes.config || {};
    applyThemeColors(currentConfig.themeColors);
    renderConfig();

    renderSystemIds(idsRes.ids || {});

    allLogs = logsRes || {};
    renderLogs();

    populateChannelSelects();
    renderRoleSearchResults();
    if (currentRoleMemberId) {
        loadMemberRoles(currentRoleMemberId).catch(() => null);
    }
    await loadVoices();
    if (currentUser?.perms?.canManageWarns) {
        await loadCraftingItems().catch(() => null);
    }
    if (currentUser?.perms?.canManageLaundry) {
        await loadLaundryData().catch(() => null);
    }
}

function populateChannelSelects() {
    const textChannels = (discordMeta.channels || []).filter((c) => c.type === 0 || c.type === 5);
    const opts = textChannels
        .map((c) => `<option value="${c.id}">#${escapeHtml(c.name)}</option>`)
        .join("");

    document.getElementById("msg-channel-select").innerHTML = opts || `<option value="">لا توجد رومات</option>`;
    document.getElementById("purge-channel-select").innerHTML = opts || `<option value="">لا توجد رومات</option>`;

    const roleSelect = document.getElementById("msg-mention-role");
    if (roleSelect) {
        const roleOpts = (discordMeta.roles || [])
            .map((r) => `<option value="<@&${r.id}>">@${escapeHtml(r.name)}</option>`)
            .join("");
        roleSelect.innerHTML = `<option value="">بدون رول</option>${roleOpts}`;
    }
}

function renderOverview(data) {
    document.getElementById("stat-members").textContent = data.totalMembers ?? 0;
    document.getElementById("stat-selected").textContent = data.selectedCount ?? 0;
    document.getElementById("stat-warned").textContent = data.warnedMembers ?? 0;
    document.getElementById("stat-investigation").textContent = data.underInvestigation ?? 0;
    document.getElementById("stat-active-leaves").textContent = data.activeLeaves ?? 0;
    document.getElementById("stat-pending-leaves").textContent = data.pendingLeaves ?? 0;
    document.getElementById("stat-locked-voices").textContent = data.lockedVoices ?? 0;
    document.getElementById("stat-rules").textContent = data.rulesAccepted ?? 0;

    const statusMap = {
        online: "🟢 Online",
        idle: "🌙 Idle",
        dnd: "⛔ Do Not Disturb",
        invisible: "🔘 Invisible"
    };
    document.getElementById("bot-status-pill").textContent = statusMap[data.botStatus] || data.botStatus;
    document.querySelectorAll("button[onclick^='setBotStatus']").forEach((btn) => {
        const active = btn.getAttribute("onclick")?.includes(`'${data.botStatus}'`);
        btn.style.outline = active ? "2px solid #fff" : "none";
        btn.style.opacity = active ? "1" : "0.78";
    });
}

window.setBotStatus = async (status) => {
    try {
        await api("/api/config", { method: "PUT", body: JSON.stringify({ botPresenceStatus: status }) });
        showToast(`✅ تم حفظ حالة البوت (${status}) وسيتم تطبيقها في ديسكورد خلال ثوانٍ`);
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.refreshDiscordForms = async () => {
    try {
        const res = await api("/api/tasks/refresh", { method: "POST" });
        showToast(res.updated ? "✅ تم تحديث الفورمين في ديسكورد" : "⚠️ تعذر التحديث");
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.fullBotReset = async () => {
    try {
        if (!confirm("⚠️ هل أنت متأكد من عمل ريست شامل؟ سيتم إيقاف الإجازات النشطة وسحب الرولات وتصفير الورنات ومسح اللوجات وروم اللوج مع إبقاء الفورمات في مكانها وتحديثها.")) return;
        const res = await api("/api/bot/reset", { method: "POST" });
        selectedIds.clear();
        showToast(`✅ تم عمل ريست كامل للبوت (مسح ${res.purgedLogCount ?? 0} رسالة من روم اللوج)`);
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

// =====================================================
// التاسكات والورنات (البحث بالنيك نايم في السيرفر)
// =====================================================

function getVisibleMembers() {
    const q = document.getElementById("member-search").value.trim().toLowerCase();
    const filter = document.getElementById("member-filter").value;
    const metaMap = new Map((discordMeta.members || []).map((m) => [m.userId, m]));

    return allMembers
        .map((m) => {
            const gm = metaMap.get(m.userId);
            return {
                ...m,
                displayName: gm?.displayName || m.username,
                avatarUrl: gm?.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png"
            };
        })
        .filter((m) => {
            const lvl = Number(m.warnLevel || 0);
            if (filter === "clean" && lvl !== 0) return false;
            if (filter === "warned" && !(lvl > 0 && lvl < 3)) return false;
            if (filter === "investigation" && lvl < 3) return false;
            if (filter === "selected" && !selectedIds.has(m.userId)) return false;

            if (!q) return true;
            return (
                (m.displayName || "").toLowerCase().includes(q) ||
                (m.username || "").toLowerCase().includes(q) ||
                (m.userId || "").includes(q)
            );
        });
}

function renderMembers() {
    document.getElementById("selected-count-badge").textContent = selectedIds.size;
    const visible = getVisibleMembers();
    const tbody = document.getElementById("members-tbody");

    tbody.innerHTML = visible.length
        ? visible
              .map((m) => {
                  const lvl = Number(m.warnLevel || 0);
                  const badge =
                      lvl >= 3
                          ? `<span class="pill pill-red">🔴 تحت التحقيق (3/3)</span>`
                          : lvl > 0
                            ? `<span class="pill pill-yellow">⚠️ ورن ${lvl}/3</span>`
                            : `<span class="pill pill-green">✅ سليم</span>`;
                  const checked = selectedIds.has(m.userId) ? "checked" : "";
                  return `
                    <tr>
                        <td><input type="checkbox" ${checked} onchange="toggleSelectMember('${m.userId}', this.checked)" /></td>
                        <td>
                            <div class="member-cell">
                                <img src="${escapeHtml(m.avatarUrl)}" alt="" />
                                <div>
                                    <strong>${escapeHtml(m.displayName)}</strong><br/>
                                    <small class="muted-text">@${escapeHtml(m.username)} • ${escapeHtml(m.userId)}</small>
                                </div>
                            </div>
                        </td>
                        <td>${badge}</td>
                        <td>${escapeHtml(m.lastWarnReason || "—")}</td>
                        <td>
                            <button class="btn btn-danger btn-sm" onclick="quickSingleWarn('${m.userId}')">+1 ورن</button>
                            <button class="btn btn-success btn-sm" onclick="changeWarn('${m.userId}', ${Math.max(0, lvl - 1)})">-1 ورن</button>
                            <button class="btn btn-secondary btn-sm" onclick="removeMember('${m.userId}')">إزالة</button>
                        </td>
                    </tr>`;
              })
              .join("")
        : `<tr><td colspan="5">لا يوجد أعضاء مطابقين.</td></tr>`;
}

window.toggleSelectMember = (uid, isChecked) => {
    if (isChecked) selectedIds.add(uid);
    else selectedIds.delete(uid);
    document.getElementById("selected-count-badge").textContent = selectedIds.size;
};

window.selectAllVisible = () => {
    for (const m of getVisibleMembers()) selectedIds.add(m.userId);
    renderMembers();
};

window.clearLocalSelection = async () => {
    try {
        selectedIds.clear();
        renderMembers();
        await api("/api/tasks/select", { method: "POST", body: JSON.stringify({ userIds: [] }) });
        showToast("✅ تم مسح التحديد");
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.saveSharedSelection = async () => {
    try {
        await api("/api/tasks/select", {
            method: "POST",
            body: JSON.stringify({ userIds: [...selectedIds] })
        });
        showToast(`✅ تم حفظ التحديد (${selectedIds.size} عضو) في فورم الديسكورد لمدة 12 ساعة`);
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.openActionModal = (type) => {
    if (!selectedIds.size) {
        return showToast("⚠️ حدد عضوًا واحدًا على الأقل من الجدول أولاً.");
    }
    pendingActionType = type;
    document.getElementById("action-modal-title").textContent =
        type === "alert"
            ? `🔔 إرسال تحذير شفوي (${selectedIds.size} عضو)`
            : `⚠️ إعطاء ورن رسمي (${selectedIds.size} عضو)`;
    document.getElementById("action-modal-desc").textContent =
        "سيتم إرسال الرسالة بسريّة (في الشات العام + DM) وتحديث رولات الديسكورد والفورم تلقائيًا.";
    document.getElementById("action-modal-reason").value = "";
    document.getElementById("action-modal").classList.remove("hidden");
};

window.closeActionModal = () => {
    document.getElementById("action-modal").classList.add("hidden");
    pendingActionType = null;
};

document.getElementById("action-modal-confirm").addEventListener("click", async () => {
    try {
        const reason = document.getElementById("action-modal-reason").value.trim();
        if (!reason) return showToast("⚠️ اكتب السبب أولاً.");

        const ids = [...selectedIds];
        const type = pendingActionType;
        closeActionModal();

        const endpoint = type === "alert" ? "/api/tasks/alert" : "/api/tasks/warn";
        await api(endpoint, { method: "POST", body: JSON.stringify({ userIds: ids, reason }) });
        selectedIds.clear();
        showToast(type === "alert" ? "✅ تم إرسال التحذير الشفوي" : "✅ تم تسليم الورن وتحديث الديسكورد");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

window.clearSelectedWarns = async () => {
    try {
        const ids = [...selectedIds];
        if (!ids.length && !confirm("لم تحدد أحدًا — هل تريد تصفية ورنات جميع الأعضاء؟")) return;
        const res = await api("/api/tasks/clear-warns", {
            method: "POST",
            body: JSON.stringify({ userIds: ids })
        });
        selectedIds.clear();
        showToast(`✅ تم تصفية الورنات عن ${res.clearedCount} عضو`);
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.quickSingleWarn = (uid) => {
    selectedIds = new Set([uid]);
    openActionModal("warn");
};

window.changeWarn = async (userId, nextLevel) => {
    try {
        const reason = prompt("اكتب سبب التعديل:", "تعديل من لوحة الويب");
        if (reason === null) return;
        await api(`/api/members/${userId}/warn`, {
            method: "POST",
            body: JSON.stringify({ warnLevel: nextLevel, reason })
        });
        showToast("✅ تم تحديث درجة الورن وسحب/تحديث الرول في ديسكورد");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.removeMember = async (userId) => {
    try {
        if (!confirm("هل تريد إزالة هذا العضو من الفورم؟")) return;
        await api(`/api/members/${userId}`, { method: "DELETE" });
        selectedIds.delete(userId);
        showToast("✅ تم إزالة العضو وتحديث الفورم");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.openAddMemberBox = () => {
    toggleAddMemberBox(true);
    const existingSet = new Set(allMembers.map((m) => m.userId));
    const available = (discordMeta.members || []).filter((m) => m.hasFakhany && !existingSet.has(m.userId));
    const box = document.getElementById("available-fakhany-list");
    box.innerHTML = available.length
        ? available
              .map(
                  (m) => `
            <button class="chip-btn" onclick="addSingleFakhanyMember('${m.userId}')">
                <img src="${escapeHtml(m.avatarUrl)}" alt="" />
                <span>➕ ${escapeHtml(m.displayName)}</span>
            </button>`
              )
              .join("")
        : `<p class="muted-text">كل الأعضاء حاملي رول الفكهاني مضافين بالفعل.</p>`;
};

window.toggleAddMemberBox = (show) => {
    document.getElementById("add-member-box").classList.toggle("hidden", !show);
};

window.addSingleFakhanyMember = async (uid) => {
    try {
        const res = await api("/api/tasks/add", { method: "POST", body: JSON.stringify({ userIds: [uid] }) });
        showToast(res.addedCount ? "✅ تمت إضافة العضو للفورم" : "⚠️ تعذر الإضافة");
        await loadAllData();
        openAddMemberBox();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

// =====================================================
// الإجازات (مع عمود الإداري + زر تمديد الإجازة)
// =====================================================

function renderLeaves() {
    const filter = document.getElementById("leave-filter").value;
    const tbody = document.getElementById("leaves-tbody");
    const filtered = allLeaves.filter((l) => filter === "all" || l.status === filter);
    const statusBadges = {
        pending: `<span class="pill pill-yellow">⏳ معلقة</span>`,
        active: `<span class="pill pill-green">🟢 نشطة</span>`,
        completed: `<span class="pill pill-purple">✅ منتهية</span>`,
        rejected: `<span class="pill pill-red">❌ مرفوضة</span>`
    };

    tbody.innerHTML = filtered.length
        ? filtered
              .map((l) => {
                  let actions = "—";
                  if (l.status === "pending") {
                      actions = `
                        <button class="btn btn-success btn-sm" onclick="approveLeave('${l._id}')">قبول</button>
                        <button class="btn btn-danger btn-sm" onclick="rejectLeave('${l._id}')">رفض</button>`;
                  } else if (l.status === "active") {
                      actions = `
                        <button class="btn btn-primary btn-sm" onclick="extendLeave('${l._id}')">⏱️ تمديد</button>
                        <button class="btn btn-danger btn-sm" onclick="stopLeave('${l._id}')">إيقاف</button>`;
                  }

                  let adminText = "";
                  if (l.status !== "pending") {
                      const adminId = l.approvedBy || l.rejectedBy;
                      if (adminId) {
                          adminText = adminId === "web_dashboard" ? "لوحة الويب" : escapeHtml(resolveMemberName(adminId));
                      }
                  }

                  const rejectionText = l.rejectionReason ? escapeHtml(l.rejectionReason) : "—";

                  return `
                    <tr>
                        <td><strong>${escapeHtml(resolveMemberName(l.userId, l.username))}</strong><br/><small class="muted-text">${escapeHtml(l.userId)}</small></td>
                        <td>${l.durationDays} يوم</td>
                        <td>${escapeHtml(l.reason || "—")}</td>
                        <td>${adminText || "—"}</td>
                        <td>${rejectionText}</td>
                        <td>${statusBadges[l.status] || l.status}</td>
                        <td>${formatDate(l.expectedEndDate)}</td>
                        <td>${actions}</td>
                    </tr>`;
              })
              .join("")
        : `<tr><td colspan="8">لا توجد إجازات مطابقة.</td></tr>`;
}

document.getElementById("add-leave-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        await api("/api/leaves/add", {
            method: "POST",
            body: JSON.stringify({
                userId: document.getElementById("leave-add-uid").value.trim(),
                days: document.getElementById("leave-add-days").value,
                reason: document.getElementById("leave-add-reason").value.trim()
            })
        });
        e.target.reset();
        showToast("✅ تم إضافة الإجازة وإعطاء الرول وإرسال DM");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

window.approveLeave = async (id) => {
    try {
        await api(`/api/leaves/${id}/approve`, { method: "POST" });
        showToast("✅ تمت الموافقة وإعطاء الرول وإرسال الإشعار");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.rejectLeave = async (id) => {
    try {
        const reason = prompt("سبب رفض الإجازة:");
        if (!reason) return;
        await api(`/api/leaves/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) });
        showToast("✅ تم رفض الإجازة وإرسال السبب للعضو");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.extendLeave = async (id) => {
    try {
        const days = prompt("أدخل عدد الأيام الإضافية:");
        if (!days) return;
        await api(`/api/leaves/${id}/extend`, { method: "POST", body: JSON.stringify({ extraDays: Number(days) }) });
        showToast("✅ تم تمديد الإجازة وإرسال DM للعضو");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.stopLeave = async (id) => {
    try {
        const reason = prompt("سبب إيقاف الإجازة (سيصل للعضو في الخاص):");
        if (!reason) return;
        await api(`/api/leaves/${id}/stop`, { method: "POST", body: JSON.stringify({ reason }) });
        showToast("✅ تم إيقاف الإجازة وسحب الرول وإرسال DM");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.purgeLeaveRoom = async () => {
    try {
        if (!confirm("مسح كل الرسائل من روم الإجازات ما عدا فورم التقديم؟")) return;
        const res = await api("/api/leaves/purge", { method: "POST" });
        showToast(`✅ تم مسح ${res.deletedCount} رسالة من روم الإجازات`);
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

// =====================================================
// الفويسات
// =====================================================

window.loadVoices = async () => {
    try {
        const res = await api("/api/voices");
        const lockedSet = new Set((res.lockedVoices || []).map((v) => v.channelId));

        document.getElementById("locked-voices-list").innerHTML = res.lockedVoices?.length
            ? res.lockedVoices
                  .map(
                      (v) => `
                <li>
                    <span>🔒 <strong>${escapeHtml(v.channelName || v.channelId)}</strong></span>
                    <button class="btn btn-success btn-sm" onclick="unlockVoice('${v.channelId}')">🔓 فتح الفويس</button>
                </li>`
                  )
                  .join("")
            : `<li>لا توجد فويسات مقفولة بالبوت حاليًا</li>`;

        document.getElementById("all-voices-list").innerHTML = res.voices?.length
            ? res.voices
                  .map((v) => {
                      const isLocked = lockedSet.has(v.id);
                      return `
                    <li>
                        <span>🔊 ${escapeHtml(v.name)}</span>
                        ${
                            isLocked
                                ? `<button class="btn btn-success btn-sm" onclick="unlockVoice('${v.id}')">🔓 فتح</button>`
                                : `<button class="btn btn-danger btn-sm" onclick="lockVoice('${v.id}')">🔒 قفل</button>`
                        }
                    </li>`;
                  })
                  .join("")
            : `<li>لا توجد رومات صوتية</li>`;
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.lockVoice = async (channelId) => {
    try {
        await api("/api/voices/lock", { method: "POST", body: JSON.stringify({ channelIds: [channelId] }) });
        showToast("🔒 تم قفل الفويس ونقله لقائمة المقفولة");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.unlockVoice = async (channelId) => {
    try {
        await api("/api/voices/unlock", { method: "POST", body: JSON.stringify({ channelIds: [channelId] }) });
        showToast("🔓 تم فتح الفويس");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

// =====================================================
// الراديو
// =====================================================

document.getElementById("radio-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        await api("/api/radio/update", {
            method: "POST",
            body: JSON.stringify({
                radioNumber: document.getElementById("radio-number").value.trim(),
                password: document.getElementById("radio-password").value.trim(),
                creatorName: document.getElementById("radio-creator").value.trim() || "الإدارة",
                notes: document.getElementById("radio-notes").value.trim()
            })
        });
        showToast("📡 تم نشر صورة الراديو في ديسكورد بـ @everyone");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

window.resetRadio = async () => {
    try {
        if (!confirm("مسح كل رسائل روم الراديو وإعادة تفعيل زر إنشاء راديو؟")) return;
        const res = await api("/api/radio/reset", { method: "POST" });
        showToast(`✅ تم تصفير الراديو (مسح ${res.deletedCount} رسالة)`);
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

// =====================================================
// الرسائل وتصفية الرومات (مع عرض محتوى الرسائل بوضوح)
// =====================================================

document.getElementById("msg-target-type").addEventListener("change", (e) => {
    const isDm = e.target.value === "dm";
    document.getElementById("msg-channel-wrap").classList.toggle("hidden", isDm);
    document.getElementById("msg-dm-wrap").classList.toggle("hidden", !isDm);
});

document.getElementById("send-msg-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        const targetType = document.getElementById("msg-target-type").value;
        const targetId =
            targetType === "dm"
                ? document.getElementById("msg-dm-uid").value.trim()
                : document.getElementById("msg-channel-select").value;

        const mentionParts = [
            document.getElementById("msg-mention").value,
            document.getElementById("msg-mention-role")?.value || ""
        ].filter(Boolean);

        await api("/api/messages/send", {
            method: "POST",
            body: JSON.stringify({
                targetType,
                targetId,
                author: document.getElementById("msg-author")?.value.trim() || null,
                title: document.getElementById("msg-title").value.trim() || null,
                footer: document.getElementById("msg-footer")?.value.trim() || null,
                color: document.getElementById("msg-color")?.value || null,
                imageUrl: document.getElementById("msg-image").value.trim() || null,
                thumbnailUrl: document.getElementById("msg-thumbnail")?.value.trim() || null,
                mention: mentionParts.join(" ") || null,
                style: document.getElementById("msg-style").value,
                message: document.getElementById("msg-content").value.trim()
            })
        });
        document.getElementById("msg-content").value = "";
        showToast("✅ تم إرسال الرسالة بنجاح");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

function extractMessageImages(m) {
    const urls = [];
    if (Array.isArray(m.attachments)) {
        for (const a of m.attachments) {
            if (
                a.url &&
                (a.content_type?.startsWith("image/") || /\.(png|jpe?g|gif|webp)(\?|$)/i.test(a.url))
            ) {
                urls.push({ url: a.url, label: a.filename || "صورة" });
            }
        }
    }
    if (Array.isArray(m.embeds)) {
        for (const em of m.embeds) {
            if (em.image?.url) urls.push({ url: em.image.url, label: "صورة إيمبد" });
            if (em.thumbnail?.url) urls.push({ url: em.thumbnail.url, label: "صورة مصغرة" });
        }
    }
    if (Array.isArray(m.sticker_items)) {
        for (const s of m.sticker_items) {
            urls.push({ url: `https://media.discordapp.net/stickers/${s.id}.png?size=160`, label: s.name || "ستيكر" });
        }
    }
    if (Array.isArray(m.message_snapshots)) {
        for (const snap of m.message_snapshots) {
            const sm = snap?.message;
            if (Array.isArray(sm?.attachments)) {
                for (const a of sm.attachments) {
                    if (a.url) urls.push({ url: a.url, label: a.filename || "صورة محوّلة" });
                }
            }
        }
    }
    return urls;
}

function extractMessagePreview(m) {
    const parts = [];
    if (m.content) parts.push(m.content);
    if (m.embeds?.length) {
        const em = m.embeds[0];
        if (em.title) parts.push(`[${em.title}]`);
        if (em.description) parts.push(em.description);
        if (Array.isArray(em.fields) && em.fields.length) {
            parts.push(em.fields.map((f) => `${f.name}: ${f.value}`).join(" | "));
        }
    }
    if (m.attachments?.length) {
        parts.push(`📎 ${m.attachments.map((a) => a.filename).join(", ")}`);
    }
    if (m.sticker_items?.length) {
        parts.push(`🎭 ستيكر: ${m.sticker_items.map((s) => s.name).join(", ")}`);
    }
    if (m.message_snapshots?.length) {
        parts.push("↪️ رسالة محوّلة");
    }
    return parts.join(" — ").replace(/\s+/g, " ").trim() || (m.type && m.type !== 0 ? "رسالة نظام" : "رسالة فارغة");
}

window.fetchPurgeMessages = async () => {
    try {
        const channelId = document.getElementById("purge-channel-select").value;
        if (!channelId) return;
        const res = await api(`/api/channels/${channelId}/messages`);
        const list = document.getElementById("purge-messages-list");
        const msgs = res.messages || [];

        list.innerHTML = msgs.length
            ? msgs
                  .map((m) => {
                      const preview = extractMessagePreview(m);
                      const images = extractMessageImages(m);
                      const thumbsHtml = images.length
                          ? `<div class="purge-thumbs">${images
                                .map(
                                    (img) =>
                                        `<a href="${escapeHtml(img.url)}" target="_blank" rel="noopener" title="${escapeHtml(img.label)}"><img class="purge-img-thumb" src="${escapeHtml(img.url)}" alt="${escapeHtml(img.label)}" loading="lazy" /></a>`
                                )
                                .join("")}</div>`
                          : "";
                      return `
                    <li>
                        <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;width:100%;">
                            <input type="checkbox" class="purge-msg-chk" value="${m.id}" style="margin-top:4px;" />
                            <div style="word-break:break-word;flex:1;">
                                <strong>${escapeHtml(m.author?.username || "عضو")}</strong>
                                <small class="muted-text">(${formatDate(m.timestamp)})</small><br/>
                                <span>${escapeHtml(preview.slice(0, 180))}</span>
                                ${thumbsHtml}
                            </div>
                        </label>
                    </li>`;
                  })
                  .join("")
            : `<li>الروم فارغ تمامًا</li>`;

        document.getElementById("delete-selected-msgs-btn").classList.toggle("hidden", !msgs.length);
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.deleteSelectedMessages = async () => {
    try {
        const channelId = document.getElementById("purge-channel-select").value;
        const ids = [...document.querySelectorAll(".purge-msg-chk:checked")].map((c) => c.value);
        if (!ids.length) return showToast("⚠️ حدد رسالة واحدة على الأقل.");
        const res = await api(`/api/channels/${channelId}/purge`, {
            method: "POST",
            body: JSON.stringify({ messageIds: ids })
        });
        showToast(`✅ تم مسح ${res.deletedCount} رسالة`);
        await fetchPurgeMessages();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.purgeWholeChannel = async () => {
    try {
        const channelId = document.getElementById("purge-channel-select").value;
        if (!channelId || !confirm("⚠️ مسح كل رسائل هذا الروم؟")) return;
        const res = await api(`/api/channels/${channelId}/purge`, {
            method: "POST",
            body: JSON.stringify({})
        });
        showToast(`✅ تم مسح ${res.deletedCount} رسالة`);
        await fetchPurgeMessages();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

// =====================================================
// رولات الأعضاء (بحث بالنيك نايم في السيرفر أو User ID + عرض وسحب الرولات)
// =====================================================

function renderRoleSearchResults() {
    const q = (document.getElementById("role-search-input")?.value || "").trim().toLowerCase();
    const box = document.getElementById("role-search-results");
    if (!box) return;

    const list = (discordMeta.members || []).filter((m) => {
        if (!q) return true;
        return (
            (m.displayName || "").toLowerCase().includes(q) ||
            (m.username || "").toLowerCase().includes(q) ||
            (m.userId || "").includes(q)
        );
    });

    const countBadge = document.getElementById("role-members-count");
    if (countBadge) countBadge.textContent = `${list.length} عضو`;

    box.innerHTML = list.length
        ? list
              .map(
                  (m) => `
            <button class="chip-btn" onclick="loadMemberRoles('${m.userId}')">
                <img src="${escapeHtml(m.avatarUrl)}" alt="" loading="lazy" />
                <span>${escapeHtml(m.displayName)}</span>
            </button>`
              )
              .join("")
        : `<p class="muted-text">لا توجد نتائج مطابقة.</p>`;
}

window.lookupMemberByInput = async () => {
    const raw = document.getElementById("role-search-input").value.trim();
    const idMatch = raw.match(/^\d{17,20}$/);
    if (idMatch) {
        return loadMemberRoles(idMatch[0]);
    }
    const q = raw.toLowerCase();
    const found = (discordMeta.members || []).find(
        (m) =>
            (m.displayName || "").toLowerCase().includes(q) ||
            (m.username || "").toLowerCase().includes(q)
    );
    if (!found) return showToast("❌ لم يتم العثور على عضو بهذا الاسم أو الـ ID.");
    return loadMemberRoles(found.userId);
};

window.loadMemberRoles = async (userId) => {
    try {
        currentRoleMemberId = userId;
        const res = await api(`/api/members/${userId}/roles`);
        const m = res.member;
        const currentRoleIds = new Set((m.roles || []).map((r) => r.id));
        const availableToAdd = (discordMeta.roles || []).filter((r) => !currentRoleIds.has(r.id));

        const box = document.getElementById("selected-role-member-box");
        box.innerHTML = `
            <div class="member-cell mb-16">
                <img src="${escapeHtml(m.avatarUrl)}" style="width:44px;height:44px;" alt="" />
                <div>
                    <strong>${escapeHtml(m.displayName)}</strong><br/>
                    <small class="muted-text">@${escapeHtml(m.username)} • ${escapeHtml(m.userId)}</small>
                </div>
            </div>
            <div class="inline-form">
                <select id="add-role-select">
                    ${availableToAdd.map((r) => `<option value="${r.id}">@${escapeHtml(r.name)}</option>`).join("")}
                </select>
                <button class="btn btn-success btn-sm" onclick="addRoleToCurrentMember()">➕ إعطاء رول</button>
            </div>
            <h4 class="mt-10">الرولات الحالية (${m.roles.length}):</h4>
            <ul class="item-list">
                ${
                    m.roles.length
                        ? m.roles
                              .map((r) => {
                                  const colorHex = r.color ? `#${r.color.toString(16).padStart(6, "0")}` : "#a78bfa";
                                  return `
                                    <li>
                                        <span style="display:flex;align-items:center;gap:8px;">
                                            <span style="width:10px;height:10px;border-radius:50%;background:${colorHex};display:inline-block;"></span>
                                            <strong>${escapeHtml(r.name)}</strong>
                                        </span>
                                        <button class="btn btn-danger btn-sm" onclick="removeRoleFromCurrentMember('${r.id}')">➖ سحب</button>
                                    </li>`;
                              })
                              .join("")
                        : `<li>لا يملك أي رولات</li>`
                }
            </ul>
        `;
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.addRoleToCurrentMember = async () => {
    try {
        const roleId = document.getElementById("add-role-select")?.value;
        if (!currentRoleMemberId || !roleId) return;
        await api(`/api/members/${currentRoleMemberId}/roles`, {
            method: "POST",
            body: JSON.stringify({ action: "add", roleId })
        });
        showToast("✅ تم إعطاء الرول للعضو");
        await loadMemberRoles(currentRoleMemberId);
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.removeRoleFromCurrentMember = async (roleId) => {
    try {
        if (!currentRoleMemberId) return;
        await api(`/api/members/${currentRoleMemberId}/roles`, {
            method: "POST",
            body: JSON.stringify({ action: "remove", roleId })
        });
        showToast("✅ تم سحب الرول من العضو");
        await loadMemberRoles(currentRoleMemberId);
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

// =====================================================
// الصلاحيات + الألوان + الـ IDs
// =====================================================

function renderConfig() {
    const ranks = currentConfig.userRanks || [];
    document.getElementById("ranks-list").innerHTML = ranks.length
        ? ranks
              .map(
                  (r) => `
                <li>
                    <span><strong>${escapeHtml(resolveMemberName(r.userId))}</strong> (<code>${escapeHtml(r.userId)}</code>) — ${RANK_LABELS[r.rank] || r.rank}</span>
                    <button class="btn btn-danger btn-sm" onclick="removeRank('${r.userId}')">إزالة</button>
                </li>`
              )
              .join("")
        : `<li>لا يوجد رتب معينة يدويًا</li>`;

    const noself = currentConfig.noSelfRoleUserIds || [];
    document.getElementById("noself-list").innerHTML = noself.length
        ? noself
              .map(
                  (uid) => `
                <li>
                    <span><strong>${escapeHtml(resolveMemberName(uid))}</strong> (<code>${escapeHtml(uid)}</code>)</span>
                    <button class="btn btn-secondary btn-sm" onclick="removeNoSelf('${uid}')">فك المنع</button>
                </li>`
              )
              .join("")
        : `<li>القائمة فارغة</li>`;

    document.getElementById("cfg-warn-roles").value = (currentConfig.warnManagerRoles || []).join(", ");
    document.getElementById("cfg-leave-roles").value = (currentConfig.leaveManagerRoles || []).join(", ");
    document.getElementById("cfg-money-roles").value = (currentConfig.moneyCollectorRoles || []).join(", ");
    document.getElementById("cfg-voice-roles").value = (currentConfig.voiceViewRoleIds || []).join(", ");
}

function renderSystemIds(ids = {}) {
    for (const [k, v] of Object.entries(ids)) {
        const el = document.getElementById(`id-${k}`);
        if (el) el.value = v || "";
    }
}

["primary", "accent", "background", "panel", "alert", "warn", "success"].forEach((k) => {
    const clr = document.getElementById(`clr-${k}`);
    const hex = document.getElementById(`hex-${k}`);
    if (clr && hex) {
        clr.addEventListener("input", () => {
            hex.value = clr.value;
        });
        hex.addEventListener("input", () => {
            if (/^#[0-9a-f]{6}$/i.test(hex.value.trim())) clr.value = hex.value.trim();
        });
    }
});

document.getElementById("theme-colors-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        const themeColors = {};
        ["primary", "accent", "background", "panel", "alert", "warn", "success"].forEach((k) => {
            themeColors[k] = document.getElementById(`hex-${k}`).value.trim() || DEFAULT_THEME[k];
        });
        await api("/api/config", { method: "PUT", body: JSON.stringify({ themeColors }) });
        applyThemeColors(themeColors);
        showToast("✅ تم حفظ وتطبيق الألوان بنجاح");
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

window.resetDefaultColors = async () => {
    try {
        await api("/api/config", { method: "PUT", body: JSON.stringify({ themeColors: DEFAULT_THEME }) });
        applyThemeColors(DEFAULT_THEME);
        showToast("✅ تم استعادة الألوان الافتراضية");
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

document.getElementById("system-ids-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        const keys = [
            "GUILD_ID", "LOG_CHANNEL_ID", "TASK_FORM_CHANNEL_ID", "WARN_CHANNEL_ID",
            "LEAVE_FORM_ROOM_ID", "LEAVE_ALERT_CHANNEL_ID", "RADIO_CHANNEL_ID",
            "WARN_ROLE_1_ID", "WARN_ROLE_2_ID", "WARN_ROLE_3_ID",
            "FAKHANY_ROLE_ID", "NEW_FAKHANY_ROLE_ID", "LEAVE_ROLE_ID"
        ];
        const ids = {};
        for (const k of keys) {
            ids[k] = document.getElementById(`id-${k}`).value.trim();
        }
        await api("/api/system-ids", { method: "PUT", body: JSON.stringify({ ids }) });
        showToast("✅ تم حفظ آيديهات النظام في البوت والويب بنجاح");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

window.removeRank = async (uid) => {
    try {
        const nextRanks = (currentConfig.userRanks || []).filter((r) => r.userId !== uid);
        await api("/api/config", { method: "PUT", body: JSON.stringify({ userRanks: nextRanks }) });
        showToast("✅ تمت إزالة الرتبة");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.removeNoSelf = async (uid) => {
    try {
        const nextList = (currentConfig.noSelfRoleUserIds || []).filter((id) => id !== uid);
        await api("/api/config", { method: "PUT", body: JSON.stringify({ noSelfRoleUserIds: nextList }) });
        showToast("✅ تم فك المنع");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

// =====================================================
// اللوجات المطورة (مع بحث وشارات ملونة وأسماء العرض)
// =====================================================

const AUDIT_ACTION_LABELS = {
    leave_approve: "✅ موافقة على إجازة",
    leave_reject: "❌ رفض إجازة",
    leave_stop: "🛑 إيقاف إجازة",
    leave_extend: "⏱️ تمديد إجازة",
    leave_manual_add: "➕ إضافة إجازة فورية",
    voice_lock: "🔒 قفل فويس",
    voice_unlock: "🔓 فتح فويس",
    warn_add: "⚠️ إعطاء ورن",
    warn_alert: "🔔 تحذير شفوي",
    warn_clear: "🧹 تصفية الورنات",
    bot_reset: "🧹 ريست البوت"
};

function renderLogs() {
    const type = document.getElementById("log-type-select").value;
    const q = (document.getElementById("log-search-input")?.value || "").trim().toLowerCase();
    const thead = document.getElementById("logs-thead");
    const tbody = document.getElementById("logs-tbody");

    const matchQuery = (obj) => !q || JSON.stringify(obj).toLowerCase().includes(q);

    if (type === "warnings") {
        const badges = {
            alert: `<span class="pill pill-yellow">🔔 تحذير شفوي</span>`,
            warn: `<span class="pill pill-red">⚠️ ورن</span>`,
            unwarn: `<span class="pill pill-green">✅ إزالة/تصفية</span>`,
            manual_sync: `<span class="pill pill-purple">🔄 مزامنة</span>`
        };
        thead.innerHTML = `<tr><th>النوع</th><th>العضو</th><th>المستوى</th><th>السبب</th><th>بواسطة</th><th>الوقت</th></tr>`;
        const rows = (allLogs.warningLogs || []).filter(matchQuery);
        tbody.innerHTML = rows.length
            ? rows
                  .map(
                      (l) => `<tr>
                    <td>${badges[l.type] || escapeHtml(l.type)}</td>
                    <td><strong>${escapeHtml(resolveMemberName(l.userId, l.username))}</strong><br/><small class="muted-text">${escapeHtml(l.userId)}</small></td>
                    <td><span class="pill ${l.warnLevel >= 3 ? "pill-red" : l.warnLevel > 0 ? "pill-yellow" : "pill-green"}">${l.warnLevel}/3</span></td>
                    <td>${escapeHtml(l.reason)}</td>
                    <td>${escapeHtml(resolveMemberName(l.sentBy, l.sentByUsername || l.sentBy))}</td>
                    <td>${formatDate(l.createdAt)}</td>
                </tr>`
                  )
                  .join("")
            : `<tr><td colspan="6">لا توجد سجلات مطابقة.</td></tr>`;
    } else if (type === "audit") {
        thead.innerHTML = `<tr><th>الإداري</th><th>العملية</th><th>المستهدف</th><th>التفاصيل</th><th>الوقت</th></tr>`;
        const rows = (allLogs.auditLogs || []).filter(matchQuery);
        tbody.innerHTML = rows.length
            ? rows
                  .map((l) => `<tr><td>${escapeHtml(resolveMemberName(l.adminId, l.adminUsername))}</td><td><span class="pill pill-purple">${escapeHtml(AUDIT_ACTION_LABELS[l.action] || l.action)}</span></td><td>${escapeHtml(resolveMemberName(l.targetUserId, l.targetUsername || "—"))}</td><td>${escapeHtml(l.details)}</td><td>${formatDate(l.createdAt)}</td></tr>`)
                  .join("")
            : `<tr><td colspan="5">لا توجد سجلات مطابقة.</td></tr>`;
    } else if (type === "discord") {
        thead.innerHTML = `<tr><th>العنوان</th><th>التفاصيل</th><th>الوقت</th></tr>`;
        const rows = (allLogs.discordLogs || []).filter(matchQuery);
        tbody.innerHTML = rows.length
            ? rows
                  .map((m) => {
                      const em = m.embeds?.[0] || {};
                      const title = em.title || m.author?.username || "رسالة";
                      const desc = em.description || m.content || "—";
                      return `<tr><td><strong>${escapeHtml(title)}</strong></td><td>${escapeHtml(desc).slice(0, 220)}</td><td>${formatDate(m.timestamp)}</td></tr>`;
                  })
                  .join("")
            : `<tr><td colspan="3">لا توجد لوجات في قناة ديسكورد حاليًا.</td></tr>`;
    } else if (type === "messages") {
        thead.innerHTML = `<tr><th>المرسل</th><th>النوع</th><th>الوجهة</th><th>المحتوى</th><th>الوقت</th></tr>`;
        const rows = (allLogs.messageLogs || []).filter(matchQuery);
        tbody.innerHTML = rows.length
            ? rows
                  .map((l) => `<tr><td>${escapeHtml(resolveMemberName(l.senderId, l.senderUsername))}</td><td><span class="pill pill-purple">${escapeHtml(l.targetType)}</span></td><td>${escapeHtml(l.targetLabel || l.targetId)}</td><td>${escapeHtml(l.content)}</td><td>${formatDate(l.createdAt)}</td></tr>`)
                  .join("")
            : `<tr><td colspan="5">لا توجد رسائل مطابقة.</td></tr>`;
    } else if (type === "rules") {
        thead.innerHTML = `<tr><th>العضو</th><th>User ID</th><th>تاريخ الموافقة</th></tr>`;
        const rows = (allLogs.rulesAcceptances || []).filter(matchQuery);
        tbody.innerHTML = rows.length
            ? rows
                  .map((l) => `<tr><td><strong>${escapeHtml(resolveMemberName(l.userId, l.username))}</strong></td><td><code>${escapeHtml(l.userId)}</code></td><td>${formatDate(l.acceptedAt || l.createdAt)}</td></tr>`)
                  .join("")
            : `<tr><td colspan="3">لا توجد موافقات مطابقة.</td></tr>`;
    } else if (type === "voices") {
        thead.innerHTML = `<tr><th>الفويس</th><th>Channel ID</th><th>مقفول بواسطة</th><th>تاريخ القفل</th></tr>`;
        const rows = (allLogs.lockedVoices || []).filter(matchQuery);
        tbody.innerHTML = rows.length
            ? rows
                  .map((l) => `<tr><td>🔊 ${escapeHtml(l.channelName || "Voice")}</td><td><code>${escapeHtml(l.channelId)}</code></td><td>${escapeHtml(resolveMemberName(l.lockedBy, l.lockedBy))}</td><td>${formatDate(l.lockedAt)}</td></tr>`)
                  .join("")
            : `<tr><td colspan="4">لا توجد فويسات مقفولة.</td></tr>`;
    }
}

window.exportCurrentLogs = () => {
    const type = document.getElementById("log-type-select").value;
    const map = {
        warnings: allLogs.warningLogs || [],
        audit: allLogs.auditLogs || [],
        discord: allLogs.discordLogs || [],
        messages: allLogs.messageLogs || [],
        rules: allLogs.rulesAcceptances || [],
        voices: allLogs.lockedVoices || []
    };
    const blob = new Blob([JSON.stringify(map[type] || [], null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `elfaklhany-logs-${type}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
};

// =====================================================
// خانة التصنيع (إدارة الأسلحة والمواد والصورة والعدد المضاف)
// =====================================================

let allCraftingItems = [];
let selectedCraftingId = null;
const CRAFT_IMG_CACHE = {};

function getCraftCachedImg(src, cb) {
    if (!src) return null;
    if (CRAFT_IMG_CACHE[src]) return CRAFT_IMG_CACHE[src].complete ? CRAFT_IMG_CACHE[src] : null;
    const im = new Image();
    im.onload = cb;
    im.onerror = () => { CRAFT_IMG_CACHE[src] = { complete: false }; };
    im.src = src;
    CRAFT_IMG_CACHE[src] = im;
    return null;
}

async function loadCraftingItems() {
    const res = await api("/api/crafting");
    allCraftingItems = res.items || [];
    // تحميل مسبق لجميع صور التصنيع في الكاش لتظهر فورًا عند التمرير بالماوس
    getCraftCachedImg("/logo.jpg");
    allCraftingItems.forEach((it) => {
        getCraftCachedImg(it.imageUrl || `/crafting/${it.itemId}.png`);
    });
    if (!selectedCraftingId && allCraftingItems.length) {
        selectedCraftingId = allCraftingItems[0].itemId;
    } else if (selectedCraftingId && !allCraftingItems.some((i) => i.itemId === selectedCraftingId)) {
        selectedCraftingId = allCraftingItems[0]?.itemId || null;
    }
    renderCraftingList();
    renderCraftingEditor();
}

window.renderCraftingList = () => {
    const box = document.getElementById("craft-items-list");
    const countEl = document.getElementById("craft-count");
    if (!box) return;
    if (countEl) countEl.textContent = allCraftingItems.length;

    const q = (document.getElementById("craft-search")?.value || "").trim().toLowerCase();
    const filtered = allCraftingItems.filter((i) => !q || i.name.toLowerCase().includes(q));

    box.innerHTML = filtered.length
        ? filtered
              .map((it) => {
                  const thumb = it.imageUrl || `/crafting/${it.itemId}.jpg`;
                  const active = it.itemId === selectedCraftingId;
                  return `
                <button class="chip-btn" style="${active ? "border-color:var(--accent);background:var(--purple);color:#fff;" : ""}" onclick="selectCraftingItem('${escapeHtml(it.itemId)}')" onmouseenter="showCraftHover(event, '${escapeHtml(it.itemId)}')" onmousemove="moveCraftHover(event)" onmouseleave="hideCraftHover()">
                    <img src="${escapeHtml(thumb)}" onerror="this.src='/logo.jpg'" alt="" />
                    <span>${escapeHtml(it.name)}</span>
                </button>`;
              })
              .join("")
        : `<p class="muted-text">لا توجد أصناف مطابقة.</p>`;
};

window.showCraftHover = (e, itemId) => {
    const item = allCraftingItems.find((i) => i.itemId === itemId);
    const pop = document.getElementById("craft-hover-popup");
    if (!item || !pop) return;
    const catNames = { weapons: "🔫 أسلحة وذخيرة", tools: "🧰 أدوات وصناديق", medical: "🩹 طبي" };
    document.getElementById("craft-hover-img").src = item.imageUrl || `/crafting/${item.itemId}.jpg`;
    document.getElementById("craft-hover-name").textContent = item.name;
    document.getElementById("craft-hover-meta").textContent = `${catNames[item.category] || item.category} • ${item.materials?.length || 0} مواد`;
    pop.classList.remove("hidden");
    window.moveCraftHover(e);
};

window.moveCraftHover = (e) => {
    const pop = document.getElementById("craft-hover-popup");
    if (!pop || pop.classList.contains("hidden")) return;
    const left = Math.min(window.innerWidth - 300, e.clientX + 16);
    const top = Math.min(window.innerHeight - 230, Math.max(12, e.clientY - 40));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
};

window.hideCraftHover = () => {
    document.getElementById("craft-hover-popup")?.classList.add("hidden");
};

function getSelectedCraftingItem() {
    return allCraftingItems.find((i) => i.itemId === selectedCraftingId) || null;
}

window.selectCraftingItem = (itemId) => {
    selectedCraftingId = itemId;
    renderCraftingList();
    renderCraftingEditor();
};

function renderCraftingEditor() {
    const item = getSelectedCraftingItem();
    const emptyEl = document.getElementById("craft-editor-empty");
    const boxEl = document.getElementById("craft-editor-box");
    if (!emptyEl || !boxEl) return;

    if (!item) {
        emptyEl.classList.remove("hidden");
        boxEl.classList.add("hidden");
        return;
    }

    emptyEl.classList.add("hidden");
    boxEl.classList.remove("hidden");

    document.getElementById("craft-edit-name").value = item.name || "";
    document.getElementById("craft-edit-cat").value = item.category || "weapons";
    document.getElementById("craft-edit-img").value = item.imageUrl || "";
    const noteEl = document.getElementById("craft-edit-note");
    if (noteEl) noteEl.value = item.note || "";

    renderCraftingMaterialsList();
    drawCraftingPreview();
}

function renderCraftingMaterialsList() {
    const item = getSelectedCraftingItem();
    const list = document.getElementById("craft-materials-list");
    if (!item || !list) return;

    list.innerHTML = (item.materials || []).length
        ? item.materials
              .map(
                  (m, idx) => `
                <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--panel-2);">
                    <strong style="min-width:110px;">${escapeHtml(m.name)}</strong>
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <small class="muted-text">الأساسي:</small>
                        <input type="number" min="1" value="${m.qty}" onchange="updateCraftMat(${idx}, 'qty', this.value)" style="width:70px;" />
                        <small style="color:#fb923c;">المضاف:</small>
                        <button type="button" class="btn btn-secondary btn-sm" onclick="bumpCraftMat(${idx}, -1)">-</button>
                        <input type="number" min="0" value="${m.added || 0}" onchange="updateCraftMat(${idx}, 'added', this.value)" style="width:65px;" />
                        <button type="button" class="btn btn-secondary btn-sm" onclick="bumpCraftMat(${idx}, 1)">+</button>
                        <span class="pill pill-green">المجموع: ${(Number(m.qty) || 0) + (Number(m.added) || 0)}</span>
                        <button type="button" class="btn btn-danger btn-sm" onclick="removeCraftMat(${idx})">✕</button>
                    </div>
                </div>`
              )
              .join("")
        : `<p class="muted-text">لا توجد مواد — أضف مادة من الأعلى.</p>`;
}

window.updateCraftMat = (idx, key, val) => {
    const item = getSelectedCraftingItem();
    if (!item || !item.materials[idx]) return;
    item.materials[idx][key] = Math.max(key === "qty" ? 1 : 0, Number(val) || 0);
    renderCraftingMaterialsList();
    drawCraftingPreview();
};

window.bumpCraftMat = (idx, delta) => {
    const item = getSelectedCraftingItem();
    if (!item || !item.materials[idx]) return;
    item.materials[idx].added = Math.max(0, (Number(item.materials[idx].added) || 0) + delta);
    renderCraftingMaterialsList();
    drawCraftingPreview();
};

window.removeCraftMat = (idx) => {
    const item = getSelectedCraftingItem();
    if (!item) return;
    item.materials.splice(idx, 1);
    renderCraftingMaterialsList();
    drawCraftingPreview();
};

window.addCraftingMaterial = () => {
    const item = getSelectedCraftingItem();
    if (!item) return;
    const name = document.getElementById("craft-mat-name").value.trim();
    const qty = Math.max(1, Number(document.getElementById("craft-mat-qty").value) || 1);
    const added = Math.max(0, Number(document.getElementById("craft-mat-add").value) || 0);
    if (!name) return showToast("⚠️ اكتب اسم المادة.");
    item.materials.push({ name, qty, added });
    document.getElementById("craft-mat-name").value = "";
    document.getElementById("craft-mat-qty").value = "";
    document.getElementById("craft-mat-add").value = "";
    renderCraftingMaterialsList();
    drawCraftingPreview();
};

window.uploadCraftingImage = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        const img = new Image();
        img.onload = async () => {
            const c = document.createElement("canvas");
            c.width = 480;
            c.height = 270;
            const ctx = c.getContext("2d");
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(img, 0, 0, 480, 270);
            document.getElementById("craft-edit-img").value = c.toDataURL("image/jpeg", 0.92);
            drawCraftingPreview();
            await window.saveCurrentCraftingItem();
        };
        img.src = reader.result;
    };
    reader.readAsDataURL(file);
};

window.drawCraftingPreview = () => {
    const item = getSelectedCraftingItem();
    const canvas = document.getElementById("craft-preview-canvas");
    if (!item || !canvas) return;
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    const name = document.getElementById("craft-edit-name")?.value.trim() || item.name;
    const imgSrc = document.getElementById("craft-edit-img")?.value.trim() || `/crafting/${item.itemId}.jpg`;
    const DOTS = ["#f472b6", "#94a3b8", "#38bdf8", "#d97706", "#84cc16", "#c084fc", "#facc15", "#fb7185", "#2dd4bf"];

    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#130726");
    grad.addColorStop(0.5, "#1f0c3d");
    grad.addColorStop(1, "#0d041a");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(157, 78, 221, 0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(8, 8, W - 16, H - 16, 14);
    ctx.stroke();

    const logoImg = getCraftCachedImg("/logo.jpg", window.drawCraftingPreview);
    ctx.save();
    ctx.beginPath();
    ctx.arc(W - 54, 54, 28, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (logoImg) ctx.drawImage(logoImg, W - 82, 26, 56, 56);
    else { ctx.fillStyle = "#7b2cbf"; ctx.fill(); }
    ctx.restore();

    ctx.textAlign = "right";
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 24px Cairo, sans-serif";
    ctx.fillText(name, W - 94, 50);
    ctx.fillStyle = "#c084fc";
    ctx.font = "bold 13px Cairo, sans-serif";
    ctx.fillText("ELFAKHANY GANG • طاولة التصنيع • الكمية: 1", W - 94, 74);

    ctx.fillStyle = "rgba(255,255,255,0.05)";
    ctx.beginPath();
    ctx.roundRect(24, 18, 226, 108, 12);
    ctx.fill();
    const wImg = getCraftCachedImg(imgSrc, window.drawCraftingPreview);
    if (wImg) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(26, 20, 222, 104, 10);
        ctx.clip();
        ctx.drawImage(wImg, 26, 20, 222, 104);
        ctx.restore();
    }

    const tblX = 24;
    const tblY = 132;
    const tblW = W - 48;
    const mats = (item.materials || []).slice(0, 8);
    const rowH = mats.length > 5 ? 27 : 34;

    ctx.fillStyle = "rgba(19, 9, 36, 0.85)";
    ctx.beginPath();
    ctx.roundRect(tblX, tblY, tblW, 34 + Math.max(1, mats.length) * rowH, 12);
    ctx.fill();

    ctx.fillStyle = "rgba(123, 44, 191, 0.42)";
    ctx.beginPath();
    ctx.roundRect(tblX, tblY, tblW, 34, [12, 12, 0, 0]);
    ctx.fill();

    ctx.fillStyle = "#f3e8ff";
    ctx.font = "bold 13px Cairo, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText("المادة", W - 44, tblY + 22);
    ctx.textAlign = "center";
    ctx.fillText("الأساسي", 415, tblY + 22);
    ctx.fillText("المضاف (+)", 265, tblY + 22);
    ctx.fillText("المجموع النهائي", 110, tblY + 22);

    mats.forEach((m, idx) => {
        const y = tblY + 34 + idx * rowH;
        const base = Number(m.qty) || 0;
        const added = Number(m.added) || 0;
        ctx.fillStyle = DOTS[idx % DOTS.length];
        ctx.beginPath();
        ctx.arc(W - 44, y + rowH / 2, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.textAlign = "right";
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 13px Cairo, sans-serif";
        ctx.fillText(m.name, W - 56, y + rowH / 2 + 5);

        ctx.textAlign = "center";
        ctx.fillStyle = "#e2e8f0";
        ctx.fillText(String(base), 415, y + rowH / 2 + 5);

        ctx.fillStyle = "#fb923c";
        ctx.fillText(`${added}+`, 265, y + rowH / 2 + 5);

        ctx.fillStyle = "#34d399";
        ctx.font = "bold 13px Cairo, sans-serif";
        ctx.fillText(String(base + added), 110, y + rowH / 2 + 5);
    });

    const noteVal = document.getElementById("craft-edit-note")?.value.trim() || "";
    if (noteVal) {
        const noteY = tblY + 34 + Math.max(1, mats.length) * rowH + 10;
        if (noteY + 36 < H) {
            ctx.fillStyle = "rgba(123, 44, 191, 0.22)";
            ctx.beginPath();
            ctx.roundRect(tblX, noteY, tblW, 34, 8);
            ctx.fill();
            ctx.textAlign = "right";
            ctx.fillStyle = "#facc15";
            ctx.font = "bold 12px Cairo, sans-serif";
            ctx.fillText(`📝 ${noteVal.slice(0, 80)}`, W - 40, noteY + 21);
        }
    }
};

window.saveCurrentCraftingItem = async () => {
    try {
        const item = getSelectedCraftingItem();
        if (!item) return;
        await api(`/api/crafting/${item.itemId}`, {
            method: "PUT",
            body: JSON.stringify({
                name: document.getElementById("craft-edit-name").value.trim(),
                category: document.getElementById("craft-edit-cat").value,
                imageUrl: document.getElementById("craft-edit-img").value.trim(),
                note: document.getElementById("craft-edit-note")?.value.trim() || "",
                materials: item.materials
            })
        });
        showToast("✅ تم حفظ التعديلات وتحديث فورم الديسكورد");
        await loadCraftingItems();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.deleteCurrentCraftingItem = async () => {
    try {
        const item = getSelectedCraftingItem();
        if (!item) return;
        if (!confirm(`هل تريد حذف "${item.name}" من طاولة التصنيع؟`)) return;
        await api(`/api/crafting/${item.itemId}`, { method: "DELETE" });
        showToast("🗑️ تم حذف الصنف وتحديث الديسكورد");
        await loadCraftingItems();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.bulkCraftingAdded = async (mode, fixedVal = null) => {
    try {
        const val = fixedVal !== null ? fixedVal : Number(document.getElementById("craft-bulk-val").value) || 0;
        await api("/api/crafting/bulk-added", {
            method: "POST",
            body: JSON.stringify({ mode, value: val })
        });
        showToast("✅ تم تطبيق التعديل الجماعي على كل الأصناف وتحديث الديسكورد");
        await loadCraftingItems();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.refreshCraftingDiscord = async () => {
    try {
        await api("/api/crafting/refresh", { method: "POST" });
        showToast("✅ تم تحديث فورم التصنيع في ديسكورد");
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

document.getElementById("add-crafting-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        const name = document.getElementById("craft-new-name").value.trim();
        const category = document.getElementById("craft-new-cat").value;
        const res = await api("/api/crafting", {
            method: "POST",
            body: JSON.stringify({ name, category })
        });
        document.getElementById("craft-new-name").value = "";
        selectedCraftingId = res.item?.itemId || null;
        showToast("✅ تم إضافة الصنف وتحديث فورم الديسكورد");
        await loadCraftingItems();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

// =====================================================
// نظام غسيل الأموال (نسب + موارد + إشعارات الخاص + السجل المستقل)
// =====================================================

let laundryData = { config: { tiers: [] }, notifyUserIds: [], requests: [] };

async function loadLaundryData() {
    const res = await api("/api/laundry");
    laundryData = {
        config: res.config || { tiers: [] },
        notifyUserIds: res.notifyUserIds || [],
        requests: res.requests || []
    };
    renderLaundryAll();
}

function renderLaundryAll() {
    const reqs = laundryData.requests || [];
    const pending = reqs.filter((r) => r.status === "pending");
    const approved = reqs.filter((r) => r.status === "approved");
    const totalDirty = approved.reduce((s, r) => s + (Number(r.dirtyAmount) || 0), 0);
    const totalClean = approved.reduce((s, r) => s + (Number(r.cleanAmount) || 0), 0);

    const setEl = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setEl("lnd-stat-pending", pending.length);
    setEl("lnd-stat-approved", approved.length);
    setEl("lnd-stat-dirty", `$${totalDirty.toLocaleString()}`);
    setEl("lnd-stat-clean", `$${totalClean.toLocaleString()}`);

    const isOpen = laundryData.config?.isOpen !== false;
    const statusPill = document.getElementById("lnd-status-pill");
    if (statusPill) {
        statusPill.className = `pill ${isOpen ? "pill-green" : "pill-red"}`;
        statusPill.textContent = isOpen ? "🟢 مفتوح (متواجد)" : "🔴 مغلق (غير متواجد)";
    }
    const noteInput = document.getElementById("lnd-status-note");
    if (noteInput) {
        noteInput.value = laundryData.config?.statusNote || "";
    }

    const pBox = document.getElementById("lnd-pending-list");
    if (pBox) {
        pBox.innerHTML = pending.length
            ? pending
                  .map(
                      (r) => `
                <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--panel-2);">
                    <div>
                        <strong>👤 ${escapeHtml(resolveMemberName(r.userId, r.username))}</strong>
                        <small class="muted-text">(${formatDate(r.createdAt)})</small><br/>
                        <span>🔴 غير مغسول: <strong>$${Number(r.dirtyAmount).toLocaleString()}</strong> ← 🟢 الصافي: <strong style="color:var(--green);">$${Number(r.cleanAmount).toLocaleString()}</strong> (${r.pct}% — ${r.washCount} مرة)</span><br/>
                        <small class="muted-text">📦 الموارد: ${escapeHtml(r.materialsSummary || "بدون موارد")}</small>
                    </div>
                    <div class="btn-group">
                        <button class="btn btn-success btn-sm" onclick="approveLaundry('${r._id}')">✅ موافقة واستلام</button>
                        <button class="btn btn-danger btn-sm" onclick="rejectLaundry('${r._id}')">❌ رفض</button>
                    </div>
                </div>`
                  )
                  .join("")
            : `<p class="muted-text">لا توجد طلبات غسيل معلقة حاليًا.</p>`;
    }

    renderLaundryLogs();
    renderLaundryTiersEditor();
    renderLaundryNotifyList();
    populateLaundrySimSelects();
    window.updateLaundrySimulator();
}

window.renderLaundryLogs = () => {
    const filter = document.getElementById("lnd-log-filter")?.value || "all";
    const q = (document.getElementById("lnd-log-search")?.value || "").trim().toLowerCase();
    const tbody = document.getElementById("lnd-logs-tbody");
    if (!tbody) return;

    const list = (laundryData.requests || []).filter((r) => {
        if (filter !== "all" && r.status !== filter) return false;
        if (q) {
            const name = resolveMemberName(r.userId, r.username).toLowerCase();
            const mats = (r.materialsSummary || "").toLowerCase();
            if (!name.includes(q) && !r.userId.includes(q) && !mats.includes(q)) return false;
        }
        return true;
    });
    const badges = {
        pending: `<span class="pill pill-yellow">⏳ معلق</span>`,
        approved: `<span class="pill pill-green">✅ تم الاستلام والتسليم</span>`,
        rejected: `<span class="pill pill-red">❌ مرفوض</span>`
    };

    tbody.innerHTML = list.length
        ? list
              .map(
                  (r) => `
            <tr>
                <td><strong>${escapeHtml(resolveMemberName(r.userId, r.username))}</strong><br/><small class="muted-text">${escapeHtml(r.userId)}</small></td>
                <td style="color:var(--red);font-weight:700;">$${Number(r.dirtyAmount).toLocaleString()}</td>
                <td>${r.pct}%</td>
                <td style="color:var(--green);font-weight:700;">$${Number(r.cleanAmount).toLocaleString()}</td>
                <td>${r.washCount || 1}</td>
                <td>${escapeHtml(r.materialsSummary || "—")}</td>
                <td>${r.reviewedBy ? escapeHtml(resolveMemberName(r.reviewedBy, r.reviewedByUsername)) : "—"}</td>
                <td>${badges[r.status] || r.status}${r.rejectionReason ? `<br/><small class="muted-text">${escapeHtml(r.rejectionReason)}</small>` : ""}</td>
                <td>${formatDate(r.reviewedAt || r.createdAt)}</td>
            </tr>`
              )
              .join("")
        : `<tr><td colspan="9">لا توجد سجلات غسيل مطابقة.</td></tr>`;
};

function renderLaundryTiersEditor() {
    const box = document.getElementById("lnd-tiers-editor");
    if (!box) return;
    const tiers = laundryData.config?.tiers || [];

    box.innerHTML = tiers
        .map((t, tIdx) => {
            const redUnit = Number(t.redPerUnit) || Number(t.unitAmount) || 7500;
            const greenUnit = Number(t.greenPerUnit) || Math.floor(redUnit * ((Number(t.pct) || 87) / 100));
            const pct = Math.round((greenUnit / redUnit) * 1000) / 10;

            return `
        <div style="border:1px solid var(--border);border-radius:12px;padding:14px;background:var(--panel-2);">
            <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(145px, 1fr));gap:10px;align-items:end;margin-bottom:12px;">
                <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
                    <span class="muted-text">اسم المستوى (يظهر على الزر)</span>
                    <input type="text" value="${escapeHtml(t.label)}" onchange="laundryData.config.tiers[${tIdx}].label=this.value" placeholder="مثال: نسبة VIP" />
                </label>
                <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
                    <span style="color:var(--red);">🔴 كل كام أحمر</span>
                    <input type="number" min="1" value="${redUnit}" onchange="updateLaundryTierRatio(${tIdx}, 'red', this.value)" />
                </label>
                <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
                    <span style="color:var(--green);">🟢 يدي كام أخضر (${pct}%)</span>
                    <input type="number" min="1" value="${greenUnit}" onchange="updateLaundryTierRatio(${tIdx}, 'green', this.value)" />
                </label>
                <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
                    <span class="muted-text">الحد الأدنى للمبلغ</span>
                    <input type="number" min="0" value="${Number(t.minAmount) || 0}" onchange="laundryData.config.tiers[${tIdx}].minAmount=Number(this.value)||0" />
                </label>
                <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
                    <span class="muted-text">الحد الأقصى (0 = مفتوح)</span>
                    <input type="number" min="0" value="${Number(t.maxAmount) || 0}" onchange="laundryData.config.tiers[${tIdx}].maxAmount=Number(this.value)||0" />
                </label>
                <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;">
                    <span class="muted-text">لون الزر في ديسكورد</span>
                    <select onchange="laundryData.config.tiers[${tIdx}].buttonStyle=this.value">
                        <option value="primary" ${t.buttonStyle === "primary" ? "selected" : ""}>🟣 أزرق/بنفسجي</option>
                        <option value="secondary" ${t.buttonStyle === "secondary" ? "selected" : ""}>⚫ رمادي</option>
                        <option value="success" ${t.buttonStyle === "success" ? "selected" : ""}>🟢 أخضر</option>
                        <option value="danger" ${t.buttonStyle === "danger" ? "selected" : ""}>🔴 أحمر</option>
                    </select>
                </label>
                <button type="button" class="btn btn-danger btn-sm" onclick="removeLaundryTier(${tIdx})" title="حذف المستوى">🗑️ حذف</button>
            </div>

            <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
                <strong style="font-size:13px;">📦 موارد هذا المستوى:</strong>
                ${(t.materials || [])
                    .map((m, mIdx) => {
                        const isFixed = m.mode === "per_order" || m.mode === "per_wash";
                        const everyWashes = Math.max(1, Number(m.everyWashes) || 1);
                        return `
                    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px;border-radius:8px;background:var(--panel);">
                        <input type="text" value="${escapeHtml(m.name)}" onchange="laundryData.config.tiers[${tIdx}].materials[${mIdx}].name=this.value" placeholder="اسم المورد" style="flex:1;min-width:130px;" />
                        <small class="muted-text">الكمية:</small>
                        <input type="number" min="1" value="${m.qty}" onchange="laundryData.config.tiers[${tIdx}].materials[${mIdx}].qty=Number(this.value)||1" style="width:72px;" />
                        <select onchange="laundryData.config.tiers[${tIdx}].materials[${mIdx}].mode=this.value;renderLaundryTiersEditor()" style="width:165px;">
                            <option value="per_washes" ${!isFixed ? "selected" : ""}>حسب عدد الغسلات</option>
                            <option value="per_order" ${isFixed ? "selected" : ""}>ثابت للطلب كله</option>
                        </select>
                        ${!isFixed ? `<small class="muted-text">كل كام غسلة:</small><input type="number" min="1" value="${everyWashes}" onchange="laundryData.config.tiers[${tIdx}].materials[${mIdx}].everyWashes=Math.max(1,Number(this.value)||1)" style="width:70px;" title="مثال: 1 = كل غسلة، 2 = كل غسلتين" />` : `<span class="pill pill-purple">مرة واحدة لكل طلب</span>`}
                        <button type="button" class="btn btn-danger btn-sm" onclick="removeLaundryTierMat(${tIdx}, ${mIdx})">✕</button>
                    </div>`;
                    })
                    .join("")}
                <button type="button" class="btn btn-secondary btn-sm" onclick="addLaundryTierMat(${tIdx})" style="align-self:flex-start;">+ إضافة مورد لهذا المستوى</button>
            </div>
        </div>`;
        })
        .join("");
}

window.updateLaundryTierRatio = (tIdx, side, val) => {
    const t = laundryData.config.tiers[tIdx];
    if (!t) return;
    const num = Math.max(1, Number(val) || 1);
    if (side === "red") {
        t.redPerUnit = num;
        t.unitAmount = num;
    } else {
        t.greenPerUnit = num;
    }
    const red = Number(t.redPerUnit) || Number(t.unitAmount) || 7500;
    const green = Number(t.greenPerUnit) || 6500;
    t.pct = Math.max(1, Math.min(100, Math.round((green / red) * 100)));
    renderLaundryTiersEditor();
    window.updateLaundrySimulator();
};

function populateLaundrySimSelects() {
    const tiers = laundryData.config?.tiers || [];
    const opts = tiers.map((t) => `<option value="${escapeHtml(t.tierId)}">${escapeHtml(t.label)}</option>`).join("");
    const simSel = document.getElementById("lnd-sim-tier");
    const manSel = document.getElementById("lnd-manual-tier");
    if (simSel) simSel.innerHTML = opts;
    if (manSel) manSel.innerHTML = opts;
}

window.updateLaundrySimulator = () => {
    const simSel = document.getElementById("lnd-sim-tier");
    const simDirty = document.getElementById("lnd-sim-dirty");
    const outBox = document.getElementById("lnd-sim-result");
    if (!simSel || !simDirty || !outBox) return;

    const tiers = laundryData.config?.tiers || [];
    const tier = tiers.find((t) => t.tierId === simSel.value) || tiers[0];
    if (!tier) {
        outBox.innerHTML = `<span class="muted-text">لا توجد مستويات متاحة.</span>`;
        return;
    }

    const dirty = Math.max(0, Math.floor(Number(simDirty.value) || 0));
    const redUnit = Math.max(1, Number(tier.redPerUnit) || Number(tier.unitAmount) || 7500);
    const greenUnit = Math.max(1, Number(tier.greenPerUnit) || Math.floor(redUnit * ((Number(tier.pct) || 87) / 100)));
    const pct = Math.round((greenUnit / redUnit) * 1000) / 10;
    const washCount = Math.max(1, Math.ceil(dirty / redUnit));
    const clean = Math.floor(dirty * (greenUnit / redUnit));

    const matsText = (tier.materials || []).length
        ? tier.materials
              .map((m) => {
                  const isFixed = m.mode === "per_order" || m.mode === "per_wash";
                  const every = Math.max(1, Number(m.everyWashes) || 1);
                  const times = isFixed ? 1 : Math.max(1, Math.ceil(washCount / every));
                  return `<strong>${escapeHtml(m.name)}</strong> ×${(Number(m.qty) || 1) * times}`;
              })
              .join(" • ")
        : "بدون موارد";

    outBox.innerHTML = `
        <div>🟢 <strong>الصافي الأخضر:</strong> <span style="color:var(--green);font-weight:700;">$${clean.toLocaleString()}</span> (${pct}%) &nbsp;|&nbsp; 🔢 <strong>عدد الغسلات:</strong> ${washCount}</div>
        <div style="margin-top:4px;">📦 <strong>الموارد المطلوبة:</strong> ${matsText}</div>
    `;
};

document.getElementById("lnd-manual-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        await api("/api/laundry/requests/manual", {
            method: "POST",
            body: JSON.stringify({
                userId: document.getElementById("lnd-manual-uid").value.trim(),
                tierId: document.getElementById("lnd-manual-tier").value,
                dirtyAmount: document.getElementById("lnd-manual-dirty").value
            })
        });
        document.getElementById("lnd-manual-uid").value = "";
        document.getElementById("lnd-manual-dirty").value = "";
        showToast("✅ تم تسجيل الغسيل واعتماده في السجل");
        await loadLaundryData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

function renderLaundryNotifyList() {
    const ul = document.getElementById("lnd-notify-list");
    if (!ul) return;
    const ids = laundryData.notifyUserIds || [];
    ul.innerHTML = ids.length
        ? ids
              .map(
                  (uid) => `
            <li>
                <span>📩 <strong>${escapeHtml(resolveMemberName(uid))}</strong> <small class="muted-text">(${escapeHtml(uid)})</small></span>
                <button class="btn btn-danger btn-sm" onclick="removeLaundryNotify('${uid}')">حذف</button>
            </li>`
              )
              .join("")
        : `<li>لا يوجد أشخاص محددون حاليًا — أضف User ID بالأعلى.</li>`;
}

window.addLaundryTier = () => {
    laundryData.config.tiers = laundryData.config.tiers || [];
    laundryData.config.tiers.push({
        tierId: `tier_${Date.now()}`,
        label: "نسبة جديدة (7,500 ← 6,000)",
        redPerUnit: 7500,
        greenPerUnit: 6000,
        pct: 80,
        unitAmount: 7500,
        materials: [{ name: "ورق طباعة", qty: 1, mode: "per_washes", everyWashes: 1 }]
    });
    renderLaundryTiersEditor();
};

window.removeLaundryTier = (tIdx) => {
    if ((laundryData.config.tiers || []).length <= 1) return showToast("⚠️ يجب بقاء نسبة واحدة على الأقل.");
    laundryData.config.tiers.splice(tIdx, 1);
    renderLaundryTiersEditor();
};

window.addLaundryTierMat = (tIdx) => {
    laundryData.config.tiers[tIdx].materials = laundryData.config.tiers[tIdx].materials || [];
    laundryData.config.tiers[tIdx].materials.push({
        name: "مورد جديد",
        qty: 1,
        mode: "per_washes",
        everyWashes: 1
    });
    renderLaundryTiersEditor();
};

window.setLaundryOpen = async (isOpen) => {
    try {
        const noteInput = document.getElementById("lnd-status-note");
        const rawNote = (noteInput?.value || "").trim();
        const isOldDefault =
            !rawNote ||
            rawNote.includes("متاح لاستلام طلبات الغسيل") ||
            rawNote.includes("مغلق حاليًا");
        const statusNote = isOldDefault
            ? isOpen
                ? "متاح لاستلام طلبات الغسيل الآن"
                : "مغلق حاليًا — غير متواجد"
            : rawNote;

        await api("/api/laundry/config", {
            method: "PUT",
            body: JSON.stringify({ isOpen, statusNote })
        });
        showToast(isOpen ? "🟢 تم فتح طلبات الغسيل" : "🔴 تم قفل طلبات الغسيل");
        await loadLaundryData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.exportLaundryLogs = () => {
    const blob = new Blob([JSON.stringify(laundryData.requests || [], null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `laundry-logs-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
};

window.clearOldLaundryLogs = async () => {
    try {
        if (!confirm("هل تريد مسح السجلات المعتمدة والمرفوضة القديمة (مع إبقاء الطلبات المعلقة)؟")) return;
        await api("/api/laundry/logs/clear", { method: "POST" });
        showToast("🗑️ تم مسح سجلات الغسيل المنتهية");
        await loadLaundryData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.removeLaundryTierMat = (tIdx, mIdx) => {
    laundryData.config.tiers[tIdx].materials.splice(mIdx, 1);
    renderLaundryTiersEditor();
};

window.saveLaundryConfig = async () => {
    try {
        await api("/api/laundry/config", {
            method: "PUT",
            body: JSON.stringify({
                tiers: laundryData.config.tiers,
                notifyUserIds: laundryData.notifyUserIds
            })
        });
        showToast("✅ تم حفظ إعدادات الغسيل وتحديث فورم ديسكورد");
        await loadLaundryData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

document.getElementById("lnd-notify-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        const uid = document.getElementById("lnd-notify-uid").value.trim();
        if (!/^\d{17,20}$/.test(uid)) return showToast("❌ أدخل User ID صحيح.");
        const nextIds = [...new Set([...(laundryData.notifyUserIds || []), uid])];
        await api("/api/laundry/config", {
            method: "PUT",
            body: JSON.stringify({ notifyUserIds: nextIds })
        });
        document.getElementById("lnd-notify-uid").value = "";
        showToast("✅ تم إضافة الشخص لإشعارات الغسيل");
        await loadLaundryData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

window.removeLaundryNotify = async (uid) => {
    try {
        const nextIds = (laundryData.notifyUserIds || []).filter((id) => id !== uid);
        await api("/api/laundry/config", {
            method: "PUT",
            body: JSON.stringify({ notifyUserIds: nextIds })
        });
        showToast("✅ تمت الإزالة من إشعارات الغسيل");
        await loadLaundryData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.approveLaundry = async (id) => {
    try {
        await api(`/api/laundry/requests/${id}/approve`, { method: "POST" });
        showToast("✅ تم اعتماد الطلب وتسجيله في السجل");
        await loadLaundryData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.rejectLaundry = async (id) => {
    const reason = prompt("اكتب سبب الرفض (اختياري):") || "تم الرفض من الإدارة";
    try {
        await api(`/api/laundry/requests/${id}/reject`, {
            method: "POST",
            body: JSON.stringify({ reason })
        });
        showToast("❌ تم رفض الطلب");
        await loadLaundryData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

window.refreshLaundryDiscord = async () => {
    try {
        const res = await api("/api/laundry/refresh", { method: "POST" });
        if (!res.updated) {
            return showToast("⚠️ اضبط LAUNDRY_CHANNEL_ID من الألوان والـ IDs أو استخدم /laundry-setup في الروم.");
        }
        showToast("✅ تم تحديث فورم غسيل الأموال في ديسكورد");
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
};

// Auth & Navigation Listeners (دخول برولات ديسكورد + كود الخاص)
document.getElementById("login-step-1").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("login-error");
    errEl.classList.add("hidden");
    try {
        const userId = document.getElementById("login-user-id").value.trim();
        const res = await fetch("/api/auth/request-code", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "فشل إرسال الكود");

        pendingOtpUserId = userId;
        document.getElementById("otp-user-avatar").src = data.avatarUrl || "/logo.jpg";
        document.getElementById("otp-user-name").textContent = data.displayName || userId;
        document.getElementById("otp-user-rank").textContent = data.rankLabel || "إداري";
        document.getElementById("login-step-1").classList.add("hidden");
        document.getElementById("login-step-2").classList.remove("hidden");
        document.getElementById("login-otp-code").focus();
    } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove("hidden");
    }
});

document.getElementById("login-step-2").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("login-error");
    errEl.classList.add("hidden");
    try {
        const code = document.getElementById("login-otp-code").value.trim();
        const res = await fetch("/api/auth/verify-code", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: pendingOtpUserId, code })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "فشل التحقق");
        localStorage.setItem(TOKEN_KEY, data.token);
        applyRolePermissionsUI(data.user);
        showDashboard();
        await loadAllData();
    } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove("hidden");
    }
});

document.getElementById("login-back-btn").addEventListener("click", () => {
    pendingOtpUserId = null;
    document.getElementById("login-otp-code").value = "";
    document.getElementById("login-step-2").classList.add("hidden");
    document.getElementById("login-step-1").classList.remove("hidden");
    document.getElementById("login-error").classList.add("hidden");
});

document.getElementById("logout-btn").addEventListener("click", async () => {
    await api("/api/logout", { method: "POST" }).catch(() => null);
    localStorage.removeItem(TOKEN_KEY);
    showLogin();
});

document.getElementById("refresh-btn").addEventListener("click", async () => {
    try {
        await loadAllData();
        showToast("✅ تم تحديث كل البيانات والأسماء");
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
});

document.getElementById("member-search").addEventListener("input", renderMembers);
document.getElementById("member-filter").addEventListener("change", renderMembers);
document.getElementById("leave-filter").addEventListener("change", renderLeaves);
document.getElementById("log-type-select").addEventListener("change", renderLogs);
document.getElementById("log-search-input")?.addEventListener("input", renderLogs);
document.getElementById("role-search-input")?.addEventListener("input", renderRoleSearchResults);

const extractCleanIds = (val) =>
    String(val || "")
        .split(/[\s,،]+/)
        .map((s) => s.replace(/[<@!&>]/g, "").trim())
        .filter(Boolean);

document.getElementById("assign-rank-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        const userIds = extractCleanIds(document.getElementById("rank-user-id").value);
        if (!userIds.length) throw new Error("أدخل User ID صحيح.");
        const rank = document.getElementById("rank-value").value;
        const idSet = new Set(userIds);
        const nextRanks = (currentConfig.userRanks || []).filter((r) => !idSet.has(r.userId));
        for (const userId of idSet) {
            nextRanks.push({ userId, rank });
        }
        await api("/api/config", { method: "PUT", body: JSON.stringify({ userRanks: nextRanks }) });
        document.getElementById("rank-user-id").value = "";
        showToast(`✅ تم تعيين الرتبة لـ ${idSet.size} شخص بنجاح`);
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

document.getElementById("add-noself-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        const userIds = extractCleanIds(document.getElementById("noself-user-id").value);
        if (!userIds.length) throw new Error("أدخل User ID صحيح.");
        const nextList = [...new Set([...(currentConfig.noSelfRoleUserIds || []), ...userIds])];
        await api("/api/config", { method: "PUT", body: JSON.stringify({ noSelfRoleUserIds: nextList }) });
        document.getElementById("noself-user-id").value = "";
        showToast("✅ تم إضافة الأشخاص لقائمة منع تعديل النفس");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

document.getElementById("roles-config-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
        await api("/api/config", {
            method: "PUT",
            body: JSON.stringify({
                warnManagerRoles: extractCleanIds(document.getElementById("cfg-warn-roles").value),
                leaveManagerRoles: extractCleanIds(document.getElementById("cfg-leave-roles").value),
                moneyCollectorRoles: extractCleanIds(document.getElementById("cfg-money-roles").value),
                voiceViewRoleIds: extractCleanIds(document.getElementById("cfg-voice-roles").value)
            })
        });
        showToast("✅ تم حفظ إعدادات الرولات");
        await loadAllData();
    } catch (err) {
        showToast(`❌ ${err.message}`);
    }
});

// تحديث تلقائي كل 30 ثانية عشان الأسماء والأعضاء الجدد يظهروا أول بأول
setInterval(() => {
    if (getToken()) {
        loadAllData().catch(() => null);
    }
}, 30000);

document.getElementById("toggle-otp-login-btn")?.addEventListener("click", () => {
    document.getElementById("otp-login-box")?.classList.toggle("hidden");
});

async function initAuth() {
    const params = new URLSearchParams(window.location.search);
    const oauthToken = params.get("oauth_token");
    const authError = params.get("auth_error");

    if (oauthToken) {
        localStorage.setItem(TOKEN_KEY, oauthToken);
        window.history.replaceState(null, "", "/");
    } else if (authError) {
        const errEl = document.getElementById("login-error");
        if (errEl) {
            errEl.textContent = authError;
            errEl.classList.remove("hidden");
        }
        window.history.replaceState(null, "", "/");
    }

    if (getToken()) {
        try {
            const res = await api("/api/auth/me");
            applyRolePermissionsUI(res.user);
            showDashboard();
            await loadAllData();
            return;
        } catch {
            localStorage.removeItem(TOKEN_KEY);
        }
    }

    showLogin();
    try {
        const st = await fetch("/api/auth/discord/status").then((r) => r.json());
        const hint = document.getElementById("oauth-setup-hint");
        const uriEl = document.getElementById("oauth-redirect-uri");
        if (uriEl && st.redirectUri) uriEl.textContent = st.redirectUri;
        if (hint && !st.configured) hint.classList.remove("hidden");
    } catch {
        // ignore
    }
}

initAuth();
