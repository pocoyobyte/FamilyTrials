import React from "react";
import {
  Pencil,
  CircleDot,
  UserCog,
  ImagePlus,
  AtSign,
  Moon,
  LogOut,
  Shield,
  Ghost as GhostIcon,
} from "lucide-react";
import Avatar from "@/components/chat/Avatar";
import UserPopover from "@/components/chat/UserPopover";
import { userRoleLine } from "@/lib/userRole";

const STATUS_DOTS = {
  online: "bg-green-500",
  idle: "bg-amber-500",
  dnd: "bg-red-500",
  invisible: "bg-neutral-500",
};

function ProfileAction({ icon: Icon, label, onClick, danger = false, accent = false, testid }) {
  return (
    <button
      type="button"
      data-testid={testid}
      onClick={onClick}
      className={`cursor-pointer flex w-full items-center gap-3 rounded-md px-2 py-2 text-sm transition-colors ${
        danger
          ? "text-red-500 hover:bg-red-500/10 hover:text-red-400"
          : accent
            ? "text-indigo-300 hover:bg-indigo-500/10 hover:text-indigo-200"
            : "text-neutral-300 hover:bg-neutral-800 hover:text-neutral-50"
      }`}
    >
      <Icon className="h-4 w-4" />
      <span>{label}</span>
    </button>
  );
}

export default function SidebarContent({
  onlineUsers,
  onlineCount,
  currentUser,
  onLogout,
  onOpenAdmin,
  onPanel,
}) {
  const isAdmin = currentUser?.role === "admin";
  const headerCount = typeof onlineCount === "number" ? onlineCount : onlineUsers.length;
  return (
    <div data-testid="chat-sidebar" className="flex h-full flex-col bg-neutral-950">
      <div className="px-5 pt-5 pb-2">
        <h2
          data-testid="chat-sidebar-online-header"
          className="text-xs font-semibold uppercase tracking-[0.22em] text-neutral-500"
        >
          Online — {headerCount}
        </h2>
      </div>

      <ul
        data-testid="chat-sidebar-online-list"
        className="flex-1 overflow-y-auto px-3 pb-3"
      >
        {onlineUsers.length === 0 && (
          <li className="px-2 py-3 text-sm text-neutral-500">No one's around right now.</li>
        )}
        {onlineUsers.map((u) => (
          <li
            key={u.id}
            data-testid="chat-sidebar-online-user"
            data-username={u.username}
            data-is-ghost={u.is_ghost ? "true" : "false"}
          >
            <UserPopover user={u}>
              <button
                type="button"
                className="cursor-pointer flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-neutral-800/60"
              >
                <Avatar
                  letter={u.avatar_letter}
                  color={u.avatar_color}
                  url={u.avatar_url}
                  size="sm"
                  online
                  ringClass="ring-neutral-950"
                />
                <span className="truncate text-sm text-neutral-200">{u.username}</span>
                <span
                  className={`h-1.5 w-1.5 rounded-full ${STATUS_DOTS[u.status] || "bg-green-500"}`}
                  title={u.status}
                />
                {/* Admins see a small ghost icon next to fake users.
                    Non-admins receive the same data but without role=admin
                    so this branch is gated on isAdmin. */}
                {isAdmin && u.is_ghost && (
                  <GhostIcon
                    data-testid="online-row-ghost-mark"
                    className="ml-auto h-3.5 w-3.5 shrink-0 text-fuchsia-300/80"
                    aria-label="ghost"
                  />
                )}
                {u.role === "admin" && (
                  <span className={`${isAdmin && u.is_ghost ? "" : "ml-auto"} rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-300`}>
                    admin
                  </span>
                )}
              </button>
            </UserPopover>
          </li>
        ))}
      </ul>

      <div className="mt-auto border-t border-neutral-800">
        <div className="px-5 pt-4 pb-2">
          <h3 className="text-xs font-semibold uppercase tracking-[0.22em] text-neutral-500">
            Your profile
          </h3>
        </div>

        {currentUser && (() => {
          const myRole = userRoleLine(currentUser);
          return (
            <div className="flex items-center gap-3 px-5 pb-3">
              <Avatar
                letter={currentUser.avatar_letter}
                color={currentUser.avatar_color}
                url={currentUser.avatar_url}
                size="md"
              />
              <div className="min-w-0 flex-1">
                <div
                  className="truncate text-sm font-semibold text-neutral-50"
                  style={{ fontFamily: "'Manrope', sans-serif" }}
                >
                  {currentUser.username}
                  <span className="ml-1 text-xs font-normal text-neutral-500">
                    #{currentUser.tag}
                  </span>
                </div>
                <div
                  data-testid="profile-self-role"
                  className={`text-xs ${myRole.className}`}
                >
                  {myRole.text}
                  {myRole.muted && (
                    <>
                      <span className="text-neutral-600"> · </span>
                      <span className={myRole.mutedClassName}>Muted</span>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                data-testid="profile-edit-btn"
                aria-label="edit profile"
                onClick={() => onPanel?.("edit-full")}
                className="cursor-pointer rounded-md p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
              >
                <Pencil className="h-4 w-4" />
              </button>
            </div>
          );
        })()}

        <div className="px-3 pb-14">
          {isAdmin && (
            <ProfileAction
              testid="profile-admin-link"
              icon={Shield}
              label="Admin"
              accent
              onClick={onOpenAdmin}
            />
          )}
          <ProfileAction
            testid="profile-set-status-btn"
            icon={CircleDot}
            label="Set Status"
            onClick={() => onPanel?.("status")}
          />
          <ProfileAction
            testid="profile-edit-profile-btn"
            icon={UserCog}
            label="Edit Profile"
            onClick={() => onPanel?.("edit-full")}
          />
          <ProfileAction
            testid="profile-change-avatar-btn"
            icon={ImagePlus}
            label="Change Avatar"
            onClick={() => onPanel?.("edit-avatar")}
          />
          <ProfileAction
            testid="profile-change-username-btn"
            icon={AtSign}
            label="Change Username"
            onClick={() => onPanel?.("edit-username")}
          />
          <ProfileAction
            testid="profile-appearance-btn"
            icon={Moon}
            label="Appearance (Dark)"
            onClick={() => onPanel?.("appearance")}
          />
          <ProfileAction
            testid="profile-logout-btn"
            icon={LogOut}
            label="Log Out"
            danger
            onClick={onLogout}
          />
        </div>
      </div>
    </div>
  );
}
