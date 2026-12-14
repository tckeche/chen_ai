import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { User } from "@shared/types";
import { api, errorMessage } from "../api";
import { useAuth } from "../auth";
import { ConfirmButton } from "../components/ConfirmButton";
import { Glyph } from "../components/Glyph";
import { SecretPanel } from "../components/SecretPanel";
import { Empty, ErrorNote, Loading } from "../components/States";
import { fmtDate } from "../format";

interface Secret {
  username: string;
  password: string;
  reason: "created" | "reset";
}

export function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<User[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const [username, setUsername] = useState("");
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { users: list } = await api.listUsers();
      setUsers(list);
      setLoadError(null);
    } catch (failure) {
      setLoadError(errorMessage(failure));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const name = username.trim();
    if (!name || creating) return;
    setCreating(true);
    setActionError(null);
    try {
      const { user, password } = await api.createUser(name);
      setSecret({ username: user.username, password, reason: "created" });
      setUsername("");
      setUsers((current) => (current ? [...current, user] : [user]));
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setCreating(false);
    }
  };

  const act = async (id: string, action: () => Promise<void>) => {
    setBusyId(id);
    setActionError(null);
    try {
      await action();
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setBusyId(null);
    }
  };

  const reset = (target: User) =>
    act(target.id, async () => {
      const { password } = await api.resetPassword(target.id);
      setSecret({ username: target.username, password, reason: "reset" });
    });

  const toggle = (target: User) =>
    act(target.id, async () => {
      const { user } = await api.setUserDisabled(target.id, !target.disabled);
      setUsers((current) => current?.map((u) => (u.id === user.id ? user : u)) ?? null);
    });

  const remove = (target: User) =>
    act(target.id, async () => {
      await api.deleteUser(target.id);
      setUsers((current) => current?.filter((u) => u.id !== target.id) ?? null);
    });

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="h1">Users</h1>
          <p className="lede">Add a user, then send them the password. It is shown once.</p>
        </div>
      </header>

      <form className="panel create-user" onSubmit={create}>
        <div className="field field-grow">
          <label htmlFor="new-username">Username</label>
          <input
            id="new-username"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={creating || !username.trim()}>
          {creating ? "Adding" : "Add user"}
        </button>
      </form>

      {secret && <SecretPanel {...secret} onDone={() => setSecret(null)} />}
      {actionError && <ErrorNote message={actionError} />}
      {loadError && <ErrorNote message={loadError} onRetry={() => void load()} />}
      {!users && !loadError && <Loading label="Loading users" />}
      {users && users.length === 0 && <Empty title="No users yet">Add the first one above.</Empty>}

      {users && users.length > 0 && (
        <ul className="user-list" aria-label="Users">
          {users.map((user) => {
            const isMe = user.id === me?.id;
            const busy = busyId === user.id;
            return (
              <li key={user.id} className={`user-row${user.disabled ? " is-disabled" : ""}`}>
                <div className="user-who">
                  <p className="user-name">
                    {user.username}
                    {isMe && <span className="chip">You</span>}
                    {user.role === "admin" && <span className="chip chip-ink">Admin</span>}
                  </p>
                  <p className="task-meta">
                    <span className={`yesno ${user.disabled ? "is-no" : "is-yes"}`}>
                      <Glyph name={user.disabled ? "skip" : "check"} size={13} />
                      {user.disabled ? "Turned off" : "Active"}
                    </span>
                    <span>{user.lastLoginAt ? `Last sign in ${fmtDate(user.lastLoginAt)}` : "Never signed in"}</span>
                  </p>
                </div>
                <div className="user-actions">
                  <button type="button" className="btn btn-small" disabled={busy} onClick={() => void reset(user)}>
                    New password
                  </button>
                  {!isMe && (
                    <>
                      <button type="button" className="btn btn-small" disabled={busy} onClick={() => void toggle(user)}>
                        {user.disabled ? "Turn on" : "Turn off"}
                      </button>
                      <ConfirmButton
                        label="Delete"
                        prompt={`Delete ${user.username}?`}
                        confirmLabel="Delete user"
                        disabled={busy}
                        onConfirm={() => remove(user)}
                      />
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
