const mongoose = require("mongoose");

const taskMemberSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, unique: true },
        username: { type: String, required: true },
        warnLevel: { type: Number, default: 0, min: 0, max: 3 },
        addedBy: { type: String, default: null },
        lastWarnReason: { type: String, default: "" },
        lastWarnAt: { type: Date, default: null }
    },
    { timestamps: true }
);

const warningLogSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true },
        username: { type: String, required: true },
        type: { type: String, enum: ["alert", "warn", "unwarn", "manual_sync"], required: true },
        warnLevel: { type: Number, default: 0 },
        reason: { type: String, required: true },
        sentBy: { type: String, required: true },
        sentByUsername: { type: String, default: "" },
        guildId: { type: String, default: null }
    },
    { timestamps: true }
);

const leaveSessionSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true },
        username: { type: String, required: true },
        reason: { type: String, default: "" },
        startTime: { type: Date, default: null },
        durationDays: { type: Number, default: 0 },
        expectedEndDate: { type: Date, default: null },
        endTime: { type: Date, default: null },
        duration: { type: Number, default: 0 },
        status: { type: String, enum: ["pending", "active", "rejected", "completed"], default: "pending" },
        requestChannelId: { type: String, default: null },
        alertChannelId: { type: String, default: null },
        alertMessageId: { type: String, default: null },
        approvedBy: { type: String, default: null },
        rejectedBy: { type: String, default: null },
        rejectionReason: { type: String, default: "" }
    },
    { timestamps: true }
);

const botConfigSchema = new mongoose.Schema(
    {
        key: { type: String, required: true, unique: true, default: "main" },
        warnManagerRoles: { type: [String], default: [] },
        leaveManagerRoles: { type: [String], default: [] },
        moneyCollectorRoles: { type: [String], default: [] },
        noSelfRoleUserIds: { type: [String], default: [] },
        userRanks: {
            type: [
                {
                    userId: { type: String, required: true },
                    rank: {
                        type: String,
                        enum: ["owner", "co_owner", "leave_manager", "supervisor", "laundry_manager", "writer"],
                        required: true
                    }
                }
            ],
            default: []
        },
        voiceViewRoleIds: { type: [String], default: [] },
        botPresenceStatus: {
            type: String,
            enum: ["online", "idle", "dnd", "invisible"],
            default: "online"
        },
        laundryNotifyUserIds: { type: [String], default: [] },
        themeColors: {
            type: Object,
            default: {
                primary: "#7b2cbf",
                accent: "#9d4edd",
                background: "#0b0614",
                panel: "#140c24",
                alert: "#fff176",
                warn: "#ff6b6b",
                success: "#2ecc71"
            }
        }
    },
    { timestamps: true }
);

const auditLogSchema = new mongoose.Schema(
    {
        adminId: { type: String, required: true },
        adminUsername: { type: String, required: true },
        action: { type: String, required: true },
        targetUserId: { type: String, default: null },
        targetUsername: { type: String, default: null },
        details: { type: String, default: "" }
    },
    { timestamps: true }
);

const messageLogSchema = new mongoose.Schema(
    {
        senderId: { type: String, required: true },
        senderUsername: { type: String, required: true },
        targetType: { type: String, enum: ["dm", "channel"], required: true },
        targetId: { type: String, required: true },
        targetLabel: { type: String, default: "" },
        content: { type: String, required: true }
    },
    { timestamps: true }
);

const rulesAcceptanceSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, unique: true },
        username: { type: String, required: true },
        acceptedAt: { type: Date, default: Date.now }
    },
    { timestamps: true }
);

const lockedVoiceChannelSchema = new mongoose.Schema(
    {
        channelId: { type: String, required: true, unique: true },
        guildId: { type: String, required: true },
        channelName: { type: String, default: "" },
        lockedBy: { type: String, required: true },
        prevEveryoneConnect: { type: Boolean, default: null },
        prevRoleConnects: {
            type: [{ targetId: String, prevConnect: Boolean }],
            default: []
        },
        lockedAt: { type: Date, default: Date.now }
    },
    { timestamps: true }
);

const taskSelectionSchema = new mongoose.Schema(
    {
        key: { type: String, required: true, unique: true, default: "active_selection" },
        userIds: { type: [String], default: [] },
        lastUpdatedBy: { type: String, default: null },
        lastUpdatedAt: { type: Date, default: null }
    },
    { timestamps: true }
);

const formStateSchema = new mongoose.Schema(
    {
        key: { type: String, required: true, unique: true },
        channelId: { type: String, required: true },
        messageId: { type: String, required: true },
        guildId: { type: String, default: null }
    },
    { timestamps: true }
);

const craftingMaterialSchema = new mongoose.Schema(
    {
        name: { type: String, required: true },
        qty: { type: Number, required: true, min: 1 },
        added: { type: Number, default: 0, min: 0 }
    },
    { _id: false }
);

const craftingItemSchema = new mongoose.Schema(
    {
        itemId: { type: String, required: true, unique: true },
        name: { type: String, required: true },
        category: {
            type: String,
            enum: ["weapons", "tools", "medical"],
            default: "weapons"
        },
        imageUrl: { type: String, default: "" },
        note: { type: String, default: "" },
        materials: { type: [craftingMaterialSchema], default: [] },
        sortOrder: { type: Number, default: 0 }
    },
    { timestamps: true }
);

const laundryMaterialSchema = new mongoose.Schema(
    {
        name: { type: String, required: true },
        qty: { type: Number, required: true, min: 1 },
        mode: { type: String, enum: ["per_washes", "per_order", "per_unit", "per_wash"], default: "per_washes" },
        everyWashes: { type: Number, default: 1, min: 1 },
        perAmount: { type: Number, default: 7500, min: 1 }
    },
    { _id: false }
);

const laundryTierSchema = new mongoose.Schema(
    {
        tierId: { type: String, required: true },
        label: { type: String, required: true },
        redPerUnit: { type: Number, default: 7500, min: 1 },
        greenPerUnit: { type: Number, default: 6500, min: 1 },
        pct: { type: Number, default: 87, min: 1, max: 100 },
        unitAmount: { type: Number, default: 7500, min: 1 },
        minAmount: { type: Number, default: 100, min: 0 },
        maxAmount: { type: Number, default: 0, min: 0 },
        buttonStyle: { type: String, enum: ["primary", "secondary", "success", "danger"], default: "primary" },
        materials: { type: [laundryMaterialSchema], default: [] }
    },
    { _id: false }
);

const laundryConfigSchema = new mongoose.Schema(
    {
        key: { type: String, required: true, unique: true, default: "main" },
        isOpen: { type: Boolean, default: true },
        statusNote: { type: String, default: "متاح لاستلام طلبات الغسيل الآن" },
        tiers: { type: [laundryTierSchema], default: [] }
    },
    { timestamps: true }
);

const laundryRequestSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true },
        username: { type: String, required: true },
        dirtyAmount: { type: Number, required: true },
        tierId: { type: String, required: true },
        tierLabel: { type: String, required: true },
        pct: { type: Number, required: true },
        cleanAmount: { type: Number, required: true },
        unitAmount: { type: Number, default: 7500 },
        washCount: { type: Number, default: 1 },
        materials: { type: [{ name: String, qty: Number }], default: [] },
        materialsSummary: { type: String, default: "" },
        status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
        reviewedBy: { type: String, default: null },
        reviewedByUsername: { type: String, default: null },
        reviewedAt: { type: Date, default: null },
        rejectionReason: { type: String, default: "" }
    },
    { timestamps: true }
);

module.exports = {
    TaskMember: mongoose.model("TaskMember", taskMemberSchema),
    TaskSelection: mongoose.model("TaskSelection", taskSelectionSchema),
    FormState: mongoose.model("FormState", formStateSchema),
    WarningLog: mongoose.model("WarningLog", warningLogSchema),
    LeaveSession: mongoose.model("LeaveSession", leaveSessionSchema),
    BotConfig: mongoose.model("BotConfig", botConfigSchema),
    AuditLog: mongoose.model("AuditLog", auditLogSchema),
    MessageLog: mongoose.model("MessageLog", messageLogSchema),
    RulesAcceptance: mongoose.model("RulesAcceptance", rulesAcceptanceSchema),
    LockedVoiceChannel: mongoose.model("LockedVoiceChannel", lockedVoiceChannelSchema),
    CraftingItem: mongoose.model("CraftingItem", craftingItemSchema),
    LaundryConfig: mongoose.model("LaundryConfig", laundryConfigSchema),
    LaundryRequest: mongoose.model("LaundryRequest", laundryRequestSchema)
};
