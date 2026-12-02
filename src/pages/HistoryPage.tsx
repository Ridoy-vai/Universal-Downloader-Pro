import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DashboardLayout } from '../components/LayoutShell';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { apiRequest } from '../lib/api';
import { formatBytes } from '../../shared/downloaderLogic';
import type { DownloadHistoryDTO } from '../../shared/types';

type PendingDelete = { kind: 'record'; id: string; title: string } | { kind: 'all' };

export function HistoryPage() {
  const [items, setItems] = useState<DownloadHistoryDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '12',
        search,
        status: statusFilter,
      });
      const res = await apiRequest<{
        items: DownloadHistoryDTO[];
        total: number;
        totalPages: number;
      }>(`/api/downloader/history?${params.toString()}`);
      setItems(res.items || []);
      setTotal(res.total || 0);
      setTotalPages(res.totalPages || 1);
    } catch (err) {
      setError((err as Error).message || 'Failed to load download history.');
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter]);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (pendingDelete.kind === 'all') {
        const result = await apiRequest<{ deletedCount: number }>('/api/downloader/history', {
          method: 'DELETE',
        });
        setItems([]);
        setTotal(0);
        setTotalPages(1);
        setPage(1);
        setNotice(`${result.deletedCount} history record(s) deleted.`);
      } else {
        const id = pendingDelete.id;
        await apiRequest(`/api/downloader/history/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        const nextCount = Math.max(0, total - 1);
        const nextItems = items.filter((item) => item.id !== id);
        setItems(nextItems);
        setTotal(nextCount);
        setTotalPages(Math.max(1, Math.ceil(nextCount / 12)));
        if (nextItems.length === 0 && page > 1) setPage((current) => current - 1);
        setNotice('History record deleted.');
      }
      setPendingDelete(null);
    } catch (err) {
      setError((err as Error).message || 'Could not delete history.');
    } finally {
      setDeleteBusy(false);
    }
  }

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  return (
    <DashboardLayout title="Download History" breadcrumb="Workspace / History">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121826] p-5 sm:p-6 space-y-5">
        {/* Search & Status Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search title, platform, or URL..."
              aria-label="Search download history"
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-white"
            />
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
            {['all', 'completed', 'failed', 'cancelled'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setStatusFilter(s);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                  statusFilter === s
                    ? 'bg-white dark:bg-[#1A2234] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          {total > 0 && (
            <button
              type="button"
              onClick={() => setPendingDelete({ kind: 'all' })}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-rose-300 dark:border-rose-900/70 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear All History
            </button>
          )}
        </div>

        {notice && (
          <div role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
            {notice}
          </div>
        )}
        {error ? (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        ) : loading ? (
          <div className="space-y-2.5">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-11 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="py-12 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No download records match your filter
            </p>
            <Link
              to="/"
              className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Go to Downloader</span>
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  <th className="w-2/5 py-2.5 pr-4 font-medium">Media Title</th>
                  <th className="py-2.5 px-3 font-medium">Platform</th>
                  <th className="py-2.5 px-3 font-medium">Format</th>
                  <th className="py-2.5 px-3 font-medium text-right">Size</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 pl-3 font-medium text-right">Date</th>
                  <th className="w-12 py-2.5 pl-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {items.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 pr-4 max-w-xs">
                      <p
                        title={row.title}
                        className="max-w-full font-medium text-slate-900 dark:text-slate-100 truncate"
                      >
                        {row.title}
                      </p>
                      <p title={row.channelName} className="max-w-full text-[11px] text-slate-500 truncate">
                        {row.channelName}
                      </p>
                    </td>
                    <td className="py-3 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.platform}
                    </td>
                    <td className="py-3 px-3 font-mono uppercase text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.format} · {row.quality}
                    </td>
                    <td className="py-3 px-3 font-mono text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatBytes(row.fileSizeBytes)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`font-medium capitalize ${
                          row.status === 'completed'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : row.status === 'failed'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-3 pl-3 font-mono text-right text-slate-500 whitespace-nowrap">
                      {new Date(row.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <button
                        type="button"
                        disabled={deleteBusy}
                        onClick={() => setPendingDelete({ kind: 'record', id: row.id, title: row.title })}
                        aria-label={`Delete ${row.title} from history`}
                        title="Delete history record"
                        className="inline-flex p-1.5 rounded-md text-slate-500 hover:text-rose-600 hover:bg-rose-500/10 disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-mono">
            {total} total record(s) · Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next page"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.kind === 'all' ? 'Clear all download history?' : 'Delete this history record?'}
        description={
          pendingDelete?.kind === 'all'
            ? 'This permanently removes all of your download history records. This cannot be undone.'
            : `This permanently removes "${pendingDelete?.title || ''}" from your history. This cannot be undone.`
        }
        confirmLabel={pendingDelete?.kind === 'all' ? 'Clear All History' : 'Delete Record'}
        destructive
        busy={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </DashboardLayout>
  );
}
