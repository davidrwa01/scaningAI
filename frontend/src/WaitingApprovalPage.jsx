import { LogOut, Moon, Sun } from "lucide-react";
import Billing from "./Billing.jsx";

export default function WaitingApprovalPage({
  fbUser,
  profile,
  apiUrl,
  theme,
  toggleTheme,
  initialPlanId,
  onProfileRefresh,
  onSignOut,
}) {
  return (
    <div className="waiting-page">
      <header className="waiting-header">
        <strong className="waiting-brand">SMART-KORAFX</strong>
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
        <Billing
          fbUser={fbUser}
          apiUrl={apiUrl}
          profile={profile}
          initialPlanId={initialPlanId}
          lockedPage
          onProfileRefresh={onProfileRefresh}
        />
      </main>
    </div>
  );
}
