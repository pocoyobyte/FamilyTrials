import React from "react";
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
      <div className="flex h-screen items-center justify-center bg-neutral-950 text-sm text-neutral-400">
        Loading…
      </div>
    );
  }
  if (isAuthenticated) return <Navigate to="/chat" replace />;
  return <Landing />;
}

export default function App() {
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
              toast: "bg-neutral-900 text-neutral-50 border border-neutral-800",
              closeButton:
                "bg-neutral-800 text-neutral-300 hover:bg-neutral-700 hover:text-white border border-neutral-700",
            },
          }}
        />
      </BrowserRouter>
    </AuthProvider>
  );
}
