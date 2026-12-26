import React from 'react';
import { Appearance, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { getMobilePalette } from '@/constants/palette';
import { FONT_FAMILY_ARABIC, FONT_FAMILY_MONO, Radii, TouchTarget } from '@/constants/typography';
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
    const palette = getMobilePalette(Appearance.getColorScheme() ?? 'dark');
    return (
      <View style={[styles.container, { backgroundColor: palette.bg }]}>
        <Text style={[styles.title, { color: palette.text }]}>حدث خطأ غير متوقع</Text>
        <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
          تم حفظ بيانات الجرد المعلقة محلياً بأمان. يمكنك إعادة تشغيل الشاشة الآن.
        </Text>
        {this.state.message ? (
          <Text style={[styles.detail, { color: palette.danger }]}>{this.state.message}</Text>
        ) : null}
        <TouchableOpacity
          style={[styles.button, { backgroundColor: palette.primary }]}
          onPress={this.handleReset}
        >
          <Text style={styles.buttonText}>إعادة المحاولة</Text>
        </TouchableOpacity>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  title: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
    writingDirection: 'rtl',
  },
  subtitle: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 22,
    writingDirection: 'rtl',
  },
  detail: {
    fontFamily: FONT_FAMILY_MONO,
    fontSize: 12,
    textAlign: 'center',
  },
  button: {
    marginTop: 8,
    minHeight: TouchTarget.min,
    minWidth: 160,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontFamily: FONT_FAMILY_ARABIC,
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});
