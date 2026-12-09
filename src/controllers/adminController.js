const storage = require('../services/storageService');
const { isAdminUser } = require('../middlewares/auth.middleware');

const RECENTLY_ACTIVE_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours

function parseTimeMs(val) {
  if (!val) return 0;
  const ms = typeof val === 'number' ? val : Date.parse(val);
  return Number.isFinite(ms) ? ms : 0;
}

function resolveAuthProvider(user) {
  if (user.authProvider === 'google' || user.authProvider === 'email') {
    return user.authProvider;
  }
  if (!user.passwordHash && user.avatar) return 'google';
  return 'email';
}

exports.listUsers = (req, res, next) => {
  try {
    const rawUsers = storage.getAllUsers();
    const device = storage.getDeviceState() || {};
    const eventLogs = Array.isArray(storage.data?.eventLogs) ? storage.data.eventLogs : [];
    const nowMs = Date.now();

    const sanitizedUsers = rawUsers.map((u) => {
      const emailLower = String(u.email || '').trim().toLowerCase();
      const nameLower = String(u.name || '').trim().toLowerCase();
      const adminFlag = isAdminUser(u);
      const authProvider = resolveAuthProvider(u);

      const userEvents = eventLogs.filter((evt) => {
        if (!evt || typeof evt !== 'object') return false;
        if (evt.userId && u.id && evt.userId === u.id) return true;
        if (evt.userEmail && emailLower && String(evt.userEmail).trim().toLowerCase() === emailLower) return true;
        if (evt.user && typeof evt.user === 'string') {
          const evUser = evt.user.trim().toLowerCase();
          if (evUser === emailLower || (nameLower && evUser === nameLower)) return true;
        }
        if (evt.userName && nameLower && String(evt.userName).trim().toLowerCase() === nameLower) return true;
        return false;
      });

      const latestEventTs = userEvents.length > 0 ? userEvents[0].timestamp : null;
      const lastLoginAt = u.lastLoginAt || null;
      const lastActiveCandidates = [u.lastActiveAt, u.lastLoginAt, latestEventTs, u.createdAt]
        .map((ts) => ({ ts, ms: parseTimeMs(ts) }))
        .filter((x) => x.ms > 0)
        .sort((a, b) => b.ms - a.ms);
      const lastActiveAt = lastActiveCandidates.length > 0 ? lastActiveCandidates[0].ts : null;
      const lastActiveMs = lastActiveCandidates.length > 0 ? lastActiveCandidates[0].ms : 0;
      const isRecentlyActive = Boolean(lastActiveMs > 0 && (nowMs - lastActiveMs) <= RECENTLY_ACTIVE_WINDOW_MS);

      const linkedDeviceId = u.deviceId || (device.id ? device.id : null);
      const deviceLinked = Boolean(linkedDeviceId);

      return {
        id: u.id,
        name: u.name || (emailLower ? emailLower.split('@')[0] : 'User'),
        email: u.email,
        avatar: u.avatar || null,
        picture: u.avatar || null,
        role: adminFlag ? (u.role === 'admin' ? 'admin' : 'owner') : (u.role || 'member'),
        isAdmin: adminFlag,
        authProvider,
        createdAt: u.createdAt || null,
        lastLoginAt,
        lastActiveAt,
        isRecentlyActive,
        deviceId: linkedDeviceId,
        deviceLinked,
        deviceOnline: Boolean(deviceLinked && device.isOnline && linkedDeviceId === device.id),
        activityCount: userEvents.length,
        recentActions: userEvents.slice(0, 5).map((e) => ({
          id: e.id,
          action: e.action,
          source: e.source || null,
          timestamp: e.timestamp || null
        }))
      };
    });

    // Sort: Admins first, then most recently active, then newest created
    sanitizedUsers.sort((a, b) => {
      if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1;
      const aAct = parseTimeMs(a.lastActiveAt || a.createdAt);
      const bAct = parseTimeMs(b.lastActiveAt || b.createdAt);
      if (bAct !== aAct) return bAct - aAct;
      return parseTimeMs(b.createdAt) - parseTimeMs(a.createdAt);
    });

    const summary = {
      totalUsers: sanitizedUsers.length,
      activeRecently: sanitizedUsers.filter((u) => u.isRecentlyActive).length,
      googleUsers: sanitizedUsers.filter((u) => u.authProvider === 'google').length,
      emailUsers: sanitizedUsers.filter((u) => u.authProvider !== 'google').length,
      adminCount: sanitizedUsers.filter((u) => u.isAdmin).length,
      linkedDevicesCount: sanitizedUsers.filter((u) => u.deviceLinked).length
    };

    return res.json({
      success: true,
      storageMode: storage.mode || 'json',
      summary,
      device: {
        id: device.id || null,
        name: device.name || null,
        isOnline: Boolean(device.isOnline),
        connectionMode: device.connectionMode || 'offline',
        lastHeartbeat: device.lastHeartbeat || null
      },
      users: sanitizedUsers
    });
  } catch (err) {
    next(err);
  }
};
