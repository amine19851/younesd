import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { recordDiagnosticEvent } from '@/services/diagnosticLogger';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'حدث خطأ غير متوقع في التطبيق.',
    };
  }

  componentDidCatch(error: unknown) {
    console.error('[AppErrorBoundary]', error);
    recordDiagnosticEvent({
      level: 'error',
      source: 'react-error-boundary',
      message: error instanceof Error ? error.message : String(error ?? 'Render error'),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <View style={styles.container}>
        <Text style={styles.title}>حدث خطأ غير متوقع</Text>
        <Text style={styles.subtitle}>
          تم حفظ بيانات الجرد المعلقة محلياً بأمان. يمكنك إعادة تشغيل الشاشة الآن.
        </Text>
        {this.state.message ? <Text style={styles.detail}>{this.state.message}</Text> : null}
        <TouchableOpacity style={styles.button} onPress={this.handleReset}>
          <Text style={styles.buttonText}>إعادة المحاولة</Text>
        </TouchableOpacity>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0f172a',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  title: {
    color: '#f8fafc',
    fontSize: 20,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  subtitle: {
    color: '#cbd5e1',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 22,
  },
  detail: {
    color: '#fda4af',
    fontSize: 12,
    textAlign: 'center',
    fontFamily: 'monospace',
  },
  button: {
    marginTop: 8,
    backgroundColor: '#4f46e5',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold',
  },
});
