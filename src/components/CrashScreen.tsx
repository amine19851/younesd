import React from 'react';

export function CrashScreen({ error, onReset }: { error: Error; onReset: () => void }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        padding: 24,
        textAlign: 'center',
      }}
    >
      <div style={{ fontSize: 48 }}>⚠️</div>
      <h2>حدث خطأ غير متوقع</h2>
      <p style={{ opacity: 0.7 }}>
        تم تسجيل المشكلة تلقائياً. بياناتك ومبيعاتك غير المتزامنة محفوظة بأمان.
      </p>
      <div style={{ display: 'flex', gap: 12 }}>
        <button
          onClick={onReset}
          style={{
            padding: '12px 20px',
            fontSize: 16,
            cursor: 'pointer',
            borderRadius: '8px',
            border: '1px solid #ccc',
            backgroundColor: '#fff',
          }}
        >
          إعادة المحاولة
        </button>
        <button
          onClick={() => window.location.reload()}
          style={{
            padding: '12px 20px',
            fontSize: 16,
            cursor: 'pointer',
            borderRadius: '8px',
            border: 'none',
            backgroundColor: '#0f172a',
            color: '#fff',
          }}
        >
          إعادة تحميل التطبيق
        </button>
      </div>
      <details style={{ marginTop: 16, maxWidth: 600, opacity: 0.6, width: '100%' }}>
        <summary style={{ cursor: 'pointer' }}>تفاصيل تقنية</summary>
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            textAlign: 'left',
            fontSize: 12,
            backgroundColor: '#f1f5f9',
            padding: 12,
            borderRadius: 8,
            marginTop: 8,
          }}
        >
          {error?.message}
        </pre>
      </details>
    </div>
  );
}
