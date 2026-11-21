import React, { useEffect, useState } from 'react';
import { useInventoryReportsStore } from '../store/useInventoryReportsStore';
import { InventorySessionsList } from '../components/InventorySessionsList';
import { SessionDetailModal } from '../components/SessionDetailModal';
import { LowStockReport } from '../components/LowStockReport';
import { NewInventorySessionPage } from './NewInventorySessionPage';
import { RefreshCw, AlertCircle, Plus } from 'lucide-react';

export const InventoryReportsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'sessions' | 'lowStock'>('sessions');
  const [showNewSession, setShowNewSession] = useState(false);

  const {
    sessions,
    selectedSession,
    lowStock,
    loadingSessions,
    loadingSessionDetail,
    loadingLowStock,
    errorSessions,
    errorSessionDetail,
    errorLowStock,
    fetchSessions,
    fetchSessionDetail,
    fetchLowStock,
    clearSelectedSession,
  } = useInventoryReportsStore();

  useEffect(() => {
    if (!showNewSession) {
      if (activeTab === 'sessions') {
        fetchSessions();
      } else {
        fetchLowStock();
      }
    }
  }, [activeTab, fetchSessions, fetchLowStock, showNewSession]);

  const handleRefresh = () => {
    if (activeTab === 'sessions') fetchSessions();
    else fetchLowStock();
  };

  if (showNewSession) {
    return (
      <NewInventorySessionPage
        onBack={() => setShowNewSession(false)}
        onSessionComplete={() => {
          setShowNewSession(false);
          setActiveTab('sessions');
          fetchSessions();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
          <button
            onClick={() => setActiveTab('sessions')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-colors ${
              activeTab === 'sessions'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            جلسات الجرد
          </button>
          <button
            onClick={() => setActiveTab('lowStock')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-colors ${
              activeTab === 'lowStock'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            تقرير النواقص
          </button>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleRefresh}
            disabled={loadingSessions || loadingLowStock}
            className="flex items-center justify-center gap-2 px-4 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shadow-sm disabled:opacity-50"
          >
            <RefreshCw
              size={16}
              className={loadingSessions || loadingLowStock ? 'animate-spin' : ''}
            />
            <span className="hidden sm:inline">تحديث</span>
          </button>
          <button
            onClick={() => setShowNewSession(true)}
            className="flex items-center justify-center gap-2 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-sm transition-colors"
          >
            <Plus size={18} />
            <span>جرد جديد</span>
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="min-h-[400px]">
        {activeTab === 'sessions' && (
          <>
            {loadingSessions && sessions.length === 0 ? (
              <div className="flex justify-center py-12">
                <div className="w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : errorSessions ? (
              <div className="p-4 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-xl flex items-center gap-2 border border-rose-200 dark:border-rose-900/50">
                <AlertCircle size={20} />
                <p className="font-bold">{errorSessions}</p>
              </div>
            ) : (
              <InventorySessionsList
                sessions={sessions}
                onViewDetail={id => fetchSessionDetail(id)}
              />
            )}
          </>
        )}

        {activeTab === 'lowStock' && (
          <>
            {loadingLowStock && lowStock.length === 0 ? (
              <div className="flex justify-center py-12">
                <div className="w-8 h-8 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : errorLowStock ? (
              <div className="p-4 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-xl flex items-center gap-2 border border-rose-200 dark:border-rose-900/50">
                <AlertCircle size={20} />
                <p className="font-bold">{errorLowStock}</p>
              </div>
            ) : (
              <LowStockReport products={lowStock} />
            )}
          </>
        )}
      </div>

      <SessionDetailModal
        detail={selectedSession}
        loading={loadingSessionDetail}
        error={errorSessionDetail}
        onClose={clearSelectedSession}
      />
    </div>
  );
};
