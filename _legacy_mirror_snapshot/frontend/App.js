import React from "react";
import "@/App.css";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { AppShell } from "@/components/AppShell";
import Login from "@/pages/Login";
import TokenPage from "@/pages/Token";
import Guilds from "@/pages/Guilds";
import GuildDetail from "@/pages/GuildDetail";
import Ghosts from "@/pages/Ghosts";
import Channels from "@/pages/Channels";
import Live from "@/pages/Live";
import SettingsPage from "@/pages/Settings";

function ProtectedRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center">
        <p className="font-mono text-xs tracking-[0.3em] uppercase text-zinc-500">
          ESTABLISHING SESSION…
        </p>
      </div>
    );
  }
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return children;
}

function App() {
  return (
    <div className="App">
      <BrowserRouter>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <AppShell />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="token" replace />} />
              <Route path="token" element={<TokenPage />} />
              <Route path="guilds" element={<Guilds />} />
              <Route path="guilds/:guildId" element={<GuildDetail />} />
              <Route path="ghosts" element={<Ghosts />} />
              <Route path="channels" element={<Channels />} />
              <Route path="live" element={<Live />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </div>
  );
}

export default App;
