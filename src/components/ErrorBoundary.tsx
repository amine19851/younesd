import React from 'react';
import { CrashScreen } from './CrashScreen';
import { logDiagnostic } from '../utils/diagnostics';

type Props = { children: React.ReactNode };
type State = { error: Error | null };

export class ErrorBoundary extends React.Component<Props, State> {
  declare props: Props;
  declare setState: (state: State) => void;

  state: State = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    logDiagnostic('error', 'React crash: ' + error.message, {
      stack: error.stack,
      componentStack: info.componentStack,
    });
  }
  reset = () => {
    (this as unknown as { setState: (state: State) => void }).setState({ error: null });
  };
  render() {
    const self = this as unknown as { state: State; props: Props };
    if (self.state.error) return <CrashScreen error={self.state.error} onReset={this.reset} />;
    return self.props.children;
  }
}
