import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Clock3,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  Users,
  X,
  XCircle,
} from "lucide-react";

const filters = ["All", "Approved", "Pending", "Admins"];

function asDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value) {
  const date = asDate(value);
  return date
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)
    : "Never";
}

function initials(user) {
  const name = user.displayName || user.email || "U";
  return name
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

async function authenticatedFetch(fbUser, url, options = {}) {
  const token = await fbUser.getIdToken();
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

export default function AdminDashboard({ fbUser, profile, apiUrl }) {
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [userError, setUserError] = useState("");
  const [health, setHealth] = useState({ status: "checking", latency: null, service: "" });
  const [healthLoading, setHealthLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [busyUsers, setBusyUsers] = useState(() => new Set());
  const [actionError, setActionError] = useState("");
  const [roleConfirmation, setRoleConfirmation] = useState(null);

  const loadUsers = async () => {
    setLoadingUsers(true);
    setUserError("");
    try {
      const data = await authenticatedFetch(fbUser, `${apiUrl}/api/admin/users`);
      setUsers(Array.isArray(data.users) ? data.users : []);
    } catch (error) {
      console.error("Failed to fetch admin users:", error);
      setUserError(error.message);
    } finally {
      setLoadingUsers(false);
    }
  };

  const refreshHealth = async () => {
    setHealthLoading(true);
    const startedAt = performance.now();
    try {
      const response = await fetch(`${apiUrl}/api/health`, { cache: "no-store" });
      const latency = Math.round(performance.now() - startedAt);
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(`Health check failed (${response.status}).`);
      setHealth({ status: "online", latency, service: data.service || "Backend API" });
    } catch (error) {
      console.error("Backend health check failed:", error);
      setHealth({ status: "offline", latency: Math.round(performance.now() - startedAt), service: "" });
    } finally {
      setHealthLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
    refreshHealth();
  }, [fbUser, apiUrl]);

  const metrics = useMemo(() => {
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const approved = users.filter((user) => user.isApproved === true).length;
    const pending = users.filter((user) => user.isApproved === false).length;
    const scansToday = users.filter((user) => {
      const timestamp = asDate(user.lastScanAt)?.getTime();
      return timestamp && timestamp >= dayAgo && timestamp <= Date.now();
    }).length;
    const scanTotal = users.reduce((total, user) => total + (Number(user.scanCount) || 0), 0);
    const recent = [...users]
      .filter((user) => asDate(user.lastScanAt))
      .sort((a, b) => asDate(b.lastScanAt) - asDate(a.lastScanAt))
      .slice(0, 6);
    return { approved, pending, scansToday, scanTotal, recent };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users.filter((user) => {
      const matchesSearch =
        !query ||
        user.displayName?.toLowerCase().includes(query) ||
        user.email?.toLowerCase().includes(query);
      const matchesFilter =
        filter === "All" ||
        (filter === "Approved" && user.isApproved === true) ||
        (filter === "Pending" && user.isApproved === false) ||
        (filter === "Admins" && user.role === "admin");
      return matchesSearch && matchesFilter;
    });
  }, [users, search, filter]);

  const markBusy = (uid, busy) => {
    setBusyUsers((current) => {
      const updated = new Set(current);
      if (busy) updated.add(uid);
      else updated.delete(uid);
      return updated;
    });
  };

  const toggleAccess = async (user) => {
    const nextApproval = !user.isApproved;
    setActionError("");
    markBusy(user.uid, true);
    setUsers((current) =>
      current.map((item) => (item.uid === user.uid ? { ...item, isApproved: nextApproval } : item))
    );
    try {
      await authenticatedFetch(fbUser, `${apiUrl}/api/admin/users/${user.uid}/access`, {
        method: "PATCH",
        body: JSON.stringify({ isApproved: nextApproval }),
      });
    } catch (error) {
      setUsers((current) =>
        current.map((item) =>
          item.uid === user.uid ? { ...item, isApproved: user.isApproved } : item
        )
      );
      setActionError(error.message);
    } finally {
      markBusy(user.uid, false);
    }
  };

  const changeRole = async () => {
    if (!roleConfirmation) return;
    const { user, role } = roleConfirmation;
    setRoleConfirmation(null);
    setActionError("");
    markBusy(user.uid, true);
    setUsers((current) =>
      current.map((item) =>
        item.uid === user.uid
          ? { ...item, role, ...(role === "admin" ? { isApproved: true } : {}) }
          : item
      )
    );
    try {
      await authenticatedFetch(fbUser, `${apiUrl}/api/admin/users/${user.uid}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      });
    } catch (error) {
      setUsers((current) => current.map((item) => (item.uid === user.uid ? user : item)));
      setActionError(error.message);
    } finally {
      markBusy(user.uid, false);
    }
  };

  const isSelf = (user) => user.uid === profile.uid;

  return (
    <section className="admin-dashboard">
      <div className="admin-heading">
        <div>
          <p className="eyebrow">OPERATIONS</p>
          <h1>System monitoring</h1>
          <p className="muted">Service health, platform activity, and account access.</p>
        </div>
        <button className="button button-secondary" onClick={refreshHealth} disabled={healthLoading}>
          {healthLoading ? <Loader2 className="icon spin" /> : <RefreshCw className="icon" />}
          Refresh status
        </button>
      </div>

      <div className={`health-panel health-${health.status}`}>
        <span className="health-indicator" />
        <div className="health-copy">
          <strong>Backend {health.status === "checking" ? "checking" : health.status}</strong>
          <span>
            {health.status === "online"
              ? health.service
              : health.status === "offline"
              ? "Service is not responding"
              : "Checking service availability"}
          </span>
        </div>
        <div className="health-latency">
          <span>API latency</span>
          <strong>{health.latency === null ? "--" : `${health.latency} ms`}</strong>
        </div>
      </div>

      <div className="kpi-grid">
        <MetricCard icon={<Users />} label="Registered users" value={users.length} />
        <MetricCard icon={<CheckCircle2 />} label="Approved traders" value={metrics.approved} />
        <MetricCard icon={<Clock3 />} label="Pending requests" value={metrics.pending} />
        <MetricCard icon={<Activity />} label="AI chart scans" value={metrics.scanTotal} />
        <MetricCard icon={<Activity />} label="Active scans today" value={metrics.scansToday} />
      </div>

      <section className="panel activity-panel">
        <div className="section-heading">
          <div>
            <h2>Recent system activity</h2>
            <p className="muted">Most recently active users</p>
          </div>
        </div>
        {metrics.recent.length ? (
          <div className="activity-list">
            {metrics.recent.map((user) => (
              <div className="activity-item" key={user.uid}>
                <Avatar user={user} />
                <div className="activity-user">
                  <strong>{user.displayName || "Trader"}</strong>
                  <span>{formatDate(user.lastScanAt)}</span>
                </div>
                <span className="activity-scans tabular">{Number(user.scanCount) || 0} scans</span>
                <StatusBadge approved={user.isApproved} />
              </div>
            ))}
          </div>
        ) : (
          <p className="empty-state">No scan activity recorded yet.</p>
        )}
      </section>

      <section className="panel users-panel">
        <div className="section-heading users-heading">
          <div>
            <h2>User control</h2>
            <p className="muted">Manage account access and administrator roles.</p>
          </div>
          <label className="search-field">
            <Search className="icon" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name or email"
              aria-label="Search users by name or email"
            />
          </label>
        </div>

        <div className="filter-tabs" role="tablist" aria-label="Filter users">
          {filters.map((item) => (
            <button
              key={item}
              role="tab"
              aria-selected={filter === item}
              className={`filter-tab ${filter === item ? "selected" : ""}`}
              onClick={() => setFilter(item)}
            >
              {item}
            </button>
          ))}
        </div>

        {userError && <div className="inline-error">{userError}</div>}
        {actionError && <div className="inline-error">{actionError}</div>}
        {loadingUsers ? (
          <div className="loading-state"><Loader2 className="icon spin" /> Loading users…</div>
        ) : (
          <>
            <div className="user-table-wrap">
              <table className="user-table">
                <thead>
                  <tr>
                    <th>User</th><th>Role</th><th>Scans</th><th>Last scan</th>
                    <th>Created</th><th>Access</th><th className="align-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((user) => (
                    <UserRow
                      key={user.uid}
                      user={user}
                      self={isSelf(user)}
                      busy={busyUsers.has(user.uid)}
                      onToggleAccess={toggleAccess}
                      onChangeRole={(target) =>
                        setRoleConfirmation({ user, role: target })
                      }
                    />
                  ))}
                </tbody>
              </table>
            </div>
            <div className="user-cards">
              {filteredUsers.map((user) => (
                <UserCard
                  key={user.uid}
                  user={user}
                  self={isSelf(user)}
                  busy={busyUsers.has(user.uid)}
                  onToggleAccess={toggleAccess}
                  onChangeRole={(target) => setRoleConfirmation({ user, role: target })}
                />
              ))}
            </div>
            {!filteredUsers.length && <p className="empty-state">No users match this search.</p>}
          </>
        )}
      </section>

      {roleConfirmation && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setRoleConfirmation(null);
        }}>
          <div className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="role-title">
            <button className="icon-button modal-close" onClick={() => setRoleConfirmation(null)} aria-label="Close">
              <X className="icon" />
            </button>
            <div className="modal-symbol"><Shield /></div>
            <h2 id="role-title">{roleConfirmation.role === "admin" ? "Promote to admin?" : "Demote to user?"}</h2>
            <p>
              Change <strong>{roleConfirmation.user.displayName || roleConfirmation.user.email}</strong>
              {" "}to the {roleConfirmation.role === "admin" ? "administrator" : "standard user"} role?
            </p>
            <div className="modal-actions">
              <button className="button button-secondary" onClick={() => setRoleConfirmation(null)}>Cancel</button>
              <button className="button button-primary" onClick={changeRole}>Confirm change</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function MetricCard({ icon, label, value }) {
  return (
    <article className="metric-card">
      <span className="metric-icon">{icon}</span>
      <span className="metric-label">{label}</span>
      <strong className="metric-value tabular">{value.toLocaleString()}</strong>
    </article>
  );
}

function Avatar({ user }) {
  return <span className="user-avatar" aria-hidden="true">{initials(user)}</span>;
}

function StatusBadge({ approved }) {
  return (
    <span className={`status-badge ${approved ? "approved" : "pending"}`}>
      {approved ? "Approved" : "Pending"}
    </span>
  );
}

function UserIdentity({ user }) {
  return (
    <div className="user-identity">
      <Avatar user={user} />
      <span><strong>{user.displayName || "Trader"}</strong><small>{user.email || "No email"}</small></span>
    </div>
  );
}

function UserActions({ user, self, busy, onToggleAccess, onChangeRole }) {
  if (self) return <span className="self-label">You</span>;
  return (
    <div className="user-actions">
      <button
        className={`button button-small ${user.isApproved ? "button-danger" : "button-success"}`}
        disabled={busy}
        onClick={() => onToggleAccess(user)}
      >
        {busy ? <Loader2 className="icon spin" /> : null}
        {user.isApproved ? "Revoke access" : "Approve access"}
      </button>
      <button className="button button-small button-secondary" disabled={busy}
        onClick={() => onChangeRole(user.role === "admin" ? "user" : "admin")}>
        {user.role === "admin" ? "Demote" : "Promote"}
      </button>
    </div>
  );
}

function UserRow({ user, self, busy, onToggleAccess, onChangeRole }) {
  return (
    <tr>
      <td><UserIdentity user={user} /></td>
      <td><span className={`role-badge ${user.role === "admin" ? "admin" : ""}`}>{user.role === "admin" ? "ADMIN" : "USER"}</span></td>
      <td className="tabular">{Number(user.scanCount) || 0}</td>
      <td>{formatDate(user.lastScanAt)}</td>
      <td>{formatDate(user.createdAt)}</td>
      <td><StatusBadge approved={user.isApproved} /></td>
      <td className="align-right"><UserActions {...{ user, self, busy, onToggleAccess, onChangeRole }} /></td>
    </tr>
  );
}

function UserCard({ user, self, busy, onToggleAccess, onChangeRole }) {
  return (
    <article className="user-card">
      <div className="user-card-top">
        <UserIdentity user={user} />
        <span className={`role-badge ${user.role === "admin" ? "admin" : ""}`}>{user.role === "admin" ? "ADMIN" : "USER"}</span>
      </div>
      <div className="user-card-data">
        <span>Scans <strong className="tabular">{Number(user.scanCount) || 0}</strong></span>
        <span>Access <StatusBadge approved={user.isApproved} /></span>
        <span>Last scan <strong>{formatDate(user.lastScanAt)}</strong></span>
        <span>Created <strong>{formatDate(user.createdAt)}</strong></span>
      </div>
      <UserActions {...{ user, self, busy, onToggleAccess, onChangeRole }} />
    </article>
  );
}
