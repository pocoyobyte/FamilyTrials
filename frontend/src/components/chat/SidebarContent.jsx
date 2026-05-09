import React from "react";
import {
  Pencil,
  CircleDot,
  UserCog,
  ImagePlus,
  AtSign,
  Moon,
  LogOut,
} from "lucide-react";
import Avatar from "@/components/chat/Avatar";

function ProfileAction({ icon: Icon, label, onClick, danger = false, testid }) {
  return (
    <button
      type="button"
      data-testid={testid}
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-md px-2 py-2 text-sm transition-colors ${
        danger
          ? "text-red-500 hover:bg-red-500/10 hover:text-red-400"
          : "text-neutral-300 hover:bg-neutral-800 hover:text-neutral-50"
      }`}
    >
      <Icon className="h-4 w-4" />
      <span>{label}</span>
    </button>
  );
}

export default function SidebarContent({ onlineUsers, currentUser, onLogout }) {
  return (
    <div
      data-testid="chat-sidebar"
      className="flex h-full flex-col bg-neutral-950"
    >
      <div className="px-5 pt-5 pb-2">
        <h2
          data-testid="chat-sidebar-online-header"
          className="text-xs font-semibold uppercase tracking-[0.22em] text-neutral-500"
        >
          Online — {onlineUsers.length}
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
            className="flex items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-neutral-800/60"
          >
            <Avatar
              letter={u.avatar_letter}
              color={u.avatar_color}
              size="sm"
              online
              ringClass="ring-neutral-950"
            />
            <span className="truncate text-sm text-neutral-200">{u.username}</span>
            {u.role === "admin" && (
              <span className="ml-auto rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                admin
              </span>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-auto border-t border-neutral-800">
        <div className="px-5 pt-4 pb-2">
          <h3 className="text-xs font-semibold uppercase tracking-[0.22em] text-neutral-500">
            Your profile
          </h3>
        </div>

        {currentUser && (
          <div className="flex items-center gap-3 px-5 pb-3">
            <Avatar
              letter={currentUser.avatar_letter}
              color={currentUser.avatar_color}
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
              <div className="text-xs text-neutral-500">
                {currentUser.role === "admin" ? "Administrator" : "Member"}
              </div>
            </div>
            <button
              type="button"
              data-testid="profile-edit-btn"
              aria-label="edit profile (coming soon)"
              className="rounded-md p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
            >
              <Pencil className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="px-3 pb-14">
          <ProfileAction
            testid="profile-set-status-btn"
            icon={CircleDot}
            label="Set Status"
          />
          <ProfileAction
            testid="profile-edit-profile-btn"
            icon={UserCog}
            label="Edit Profile"
          />
          <ProfileAction
            testid="profile-change-avatar-btn"
            icon={ImagePlus}
            label="Change Avatar"
          />
          <ProfileAction
            testid="profile-change-username-btn"
            icon={AtSign}
            label="Change Username"
          />
          <ProfileAction
            testid="profile-appearance-btn"
            icon={Moon}
            label="Appearance (Dark)"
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
