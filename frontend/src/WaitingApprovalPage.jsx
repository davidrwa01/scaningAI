import { LogOut, Moon, Sun } from "lucide-react";
import Billing from "./Billing.jsx";
import SupportChatWidget from "./SupportChatWidget.jsx";
import { useSiteSettings } from "./SiteSettingsProvider.jsx";

export default function WaitingApprovalPage({
  fbUser,
  profile,
  apiUrl,
  theme,
  toggleTheme,
  initialPlanId,
  profileSyncWarning,
  profileSyncing,
  onProfileRefresh,
  onSignOut,
}) {
  const { brand } = useSiteSettings();
  return (
    <div className="waiting-page">
      <header className="waiting-header">
        <span className="waiting-brand">
          <img src="/logo.png" alt="" />
          {brand.name}
        </span>
        <div className="waiting-header-actions">
          <button
            className="theme-toggle"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          >
            {theme === "dark" ? <Sun className="icon" /> : <Moon className="icon" />}
            <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
          </button>
          <button className="button button-secondary" onClick={onSignOut}>
            <LogOut className="icon" /> Sign out
          </button>
        </div>
      </header>

      <main className="waiting-main">
        {profileSyncWarning && (
          <div className="profile-sync-warning" role="status">
            <span>{profileSyncWarning}</span>
            <button className="button button-secondary" onClick={() => onProfileRefresh?.(true)} disabled={profileSyncing}>
              {profileSyncing ? "Retrying…" : "Retry connection"}
            </button>
          </div>
        )}
        <Billing
          fbUser={fbUser}
          apiUrl={apiUrl}
          profile={profile}
          initialPlanId={initialPlanId}
          lockedPage
          onProfileRefresh={onProfileRefresh}
        />
      </main>
      <SupportChatWidget fbUser={fbUser} apiUrl={apiUrl} />
    </div>
  );
}
