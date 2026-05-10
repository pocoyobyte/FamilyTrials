import React, { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import Landing from "@/pages/Landing";
import Login from "@/pages/Login";
import Redeem from "@/pages/Redeem";
import Chat from "@/pages/Chat";
import Admin from "@/pages/Admin";
import Banned from "@/pages/Banned";
import { installAxiosErrorInterceptor } from "@/lib/api";
import "@/App.css";

// Wire up the global axios error interceptor exactly once. It owns:
//  - 403 "banned" → redirect to /banned
//  - 5xx / network failures → generic toast (unless caller opted out)
installAxiosErrorInterceptor();

function HomeGate() {
  const { isAuthenticated, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-base text-sm text-text-muted font-mono">
        loading…
      </div>
    );
  }
  if (isAuthenticated) return <Navigate to="/chat" replace />;
  return <Landing />;
}

export default function App() {
  // Always-on dark theme — mark <html> once so radix primitives that read
  // `.dark` (sonner, dropdowns, popovers) inherit the same palette.
  useEffect(() => {
    document.documentElement.classList.add("dark");
  }, []);

  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomeGate />} />
          <Route path="/login" element={<Login />} />
          <Route path="/redeem" element={<Redeem />} />
          <Route path="/banned" element={<Banned />} />
          <Route
            path="/chat"
            element={
              <ProtectedRoute>
                <Chat />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute>
                <Admin />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <Toaster
          richColors
          theme="dark"
          position="bottom-right"
          closeButton
          toastOptions={{
            classNames: {
              toast:
                "bg-elevated text-zinc-50 border border-subtle-border font-mono text-[13px]",
              closeButton:
                "bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white border border-zinc-700",
              success: "border-l-2 border-l-emerald-500",
              error: "border-l-2 border-l-red-500",
              warning: "border-l-2 border-l-amber-500",
              info: "border-l-2 border-l-emerald-500",
            },
          }}
        />
      </BrowserRouter>
    </AuthProvider>
  );
}
