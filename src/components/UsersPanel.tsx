import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import {
  listAppUsers,
  removeAppUser,
  setUserBlockStatus,
  type AppUserRecord,
} from '../services/userStore';

interface UsersPanelProps {
  currentAdminUid: string;
}

function formatDateTime(d: Date | null): string {
  if (!d) return '—';
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

export function UsersPanel({ currentAdminUid }: UsersPanelProps) {
  const [users, setUsers] = useState<AppUserRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [confirmRemoveUid, setConfirmRemoveUid] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const list = await listAppUsers();
      setUsers(list);
    } catch (err) {
      setError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'Could not load users. Make sure you are signed in as the verified admin.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleToggleBlock = async (target: AppUserRecord) => {
    if (target.uid === currentAdminUid) return;
    const nextStatus = target.status === 'blocked' ? 'active' : 'blocked';
    setBusyUid(target.uid);
    setNotice(null);
    setError(null);
    try {
      await setUserBlockStatus(target.uid, nextStatus);
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === target.uid ? { ...u, status: nextStatus, updatedAt: new Date() } : u
        )
      );
      setNotice(
        nextStatus === 'blocked'
          ? `${target.email} has been blocked.`
          : `${target.email} has been unblocked.`
      );
    } catch {
      setError('Could not update user status. Please try again.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleRemove = async (target: AppUserRecord) => {
    if (target.uid === currentAdminUid) return;
    setBusyUid(target.uid);
    setNotice(null);
    setError(null);
    try {
      await removeAppUser(target.uid);
      setUsers((prev) => prev.filter((u) => u.uid !== target.uid));
      setConfirmRemoveUid(null);
      setNotice(`${target.email} was removed from the user list.`);
    } catch {
      setError('Could not remove user. Please try again.');
    } finally {
      setBusyUid(null);
    }
  };

  const stats = useMemo(() => {
    let active = 0;
    let blocked = 0;
    for (const u of users) {
      if (u.status === 'blocked') blocked += 1;
      else active += 1;
    }
    return { total: users.length, active, blocked };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q)
    );
  }, [users, searchQuery]);

  return (
    <div className="space-y-4">
      {/* Header & Summary */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#1e40af]" aria-hidden="true" />
              Signed-In Users
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Block keeps a user out even if they sign in again. Remove deletes them from this list.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadUsers()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 cursor-pointer self-start sm:self-auto"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh List
          </button>
        </div>

        <div className="grid grid-cols-3 gap-3 mt-4 pt-4 border-t border-slate-100">
          <div>
            <div className="text-xs text-slate-500">Total Users</div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {stats.total}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Active</div>
            <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
              {stats.active}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Blocked</div>
            <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-0.5">
              {stats.blocked}
            </div>
          </div>
        </div>
      </section>

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs sm:text-sm text-emerald-900"
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs sm:text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {/* Search & Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100">
          <div className="relative max-w-sm">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name or email..."
              className="w-full h-9 pl-8 pr-3 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af]"
            />
          </div>
        </div>

        {isLoading && users.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 inline-flex items-center justify-center w-full gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#1e40af]" aria-hidden="true" />
            Loading users...
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {users.length === 0
              ? 'No signed-in users recorded yet. Users will appear here after signing in with Google.'
              : 'No users match your search.'}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Last Sign-In</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredUsers.map((u) => {
                    const isSelf = u.uid === currentAdminUid;
                    const isBusy = busyUid === u.uid;
                    const confirming = confirmRemoveUid === u.uid;
                    const initial = (u.displayName || u.email || '?').charAt(0).toUpperCase();

                    return (
                      <tr key={u.uid} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3 min-w-0">
                            {u.photoURL ? (
                              <img
                                src={u.photoURL}
                                alt=""
                                className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 font-semibold text-xs flex items-center justify-center shrink-0">
                                {initial}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 truncate">
                                {u.displayName || 'Google User'}
                                {isSelf && (
                                  <span className="ml-2 text-xs font-normal text-slate-500">
                                    (You)
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-slate-500 truncate">{u.email}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {u.role === 'admin' ? 'Admin' : 'User'}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium">
                          {u.status === 'blocked' ? (
                            <span className="text-red-700">Blocked</span>
                          ) : (
                            <span className="text-emerald-700">Active</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs font-mono tabular-nums text-slate-500">
                          {formatDateTime(u.lastLoginAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isSelf ? (
                            <span className="text-xs text-slate-400">Primary admin</span>
                          ) : confirming ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleRemove(u)}
                                disabled={isBusy}
                                className="px-2.5 py-1.5 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-60 cursor-pointer"
                              >
                                {isBusy ? 'Removing...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveUid(null)}
                                disabled={isBusy}
                                className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 rounded-md hover:bg-slate-200 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleToggleBlock(u)}
                                disabled={isBusy}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors disabled:opacity-60 cursor-pointer ${
                                  u.status === 'blocked'
                                    ? 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                                    : 'border-amber-200 text-amber-800 bg-amber-50 hover:bg-amber-100'
                                }`}
                              >
                                {u.status === 'blocked' ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    Unblock
                                  </>
                                ) : (
                                  <>
                                    <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                    Block
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveUid(u.uid)}
                                disabled={isBusy}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-60 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Remove
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredUsers.map((u) => {
                const isSelf = u.uid === currentAdminUid;
                const isBusy = busyUid === u.uid;
                const confirming = confirmRemoveUid === u.uid;
                const initial = (u.displayName || u.email || '?').charAt(0).toUpperCase();

                return (
                  <div key={u.uid} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {u.photoURL ? (
                          <img
                            src={u.photoURL}
                            alt=""
                            className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-200"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 font-semibold text-xs flex items-center justify-center shrink-0">
                            {initial}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">
                            {u.displayName || 'Google User'}
                            {isSelf && (
                              <span className="ml-1.5 text-xs font-normal text-slate-500">
                                (You)
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 truncate">{u.email}</div>
                        </div>
                      </div>
                      <span
                        className={`text-xs font-medium shrink-0 ${
                          u.status === 'blocked' ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {u.status === 'blocked' ? 'Blocked' : 'Active'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>{u.role === 'admin' ? 'Admin' : 'User'}</span>
                      <span className="font-mono tabular-nums">
                        {formatDateTime(u.lastLoginAt)}
                      </span>
                    </div>

                    {!isSelf && (
                      <div className="flex items-center gap-2">
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleRemove(u)}
                              disabled={isBusy}
                              className="flex-1 py-2 text-xs font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-60"
                            >
                              {isBusy ? 'Removing...' : 'Confirm Remove'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveUid(null)}
                              disabled={isBusy}
                              className="flex-1 py-2 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg hover:bg-slate-200"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleToggleBlock(u)}
                              disabled={isBusy}
                              className={`flex-1 inline-flex items-center justify-center gap-1 py-2 text-xs font-medium rounded-lg border ${
                                u.status === 'blocked'
                                  ? 'border-emerald-200 text-emerald-700 bg-emerald-50'
                                  : 'border-amber-200 text-amber-800 bg-amber-50'
                              }`}
                            >
                              {u.status === 'blocked' ? 'Unblock' : 'Block'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveUid(u.uid)}
                              disabled={isBusy}
                              className="flex-1 inline-flex items-center justify-center gap-1 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg"
                            >
                              Remove
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
