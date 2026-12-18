import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./button.js";
import { cx } from "./hooks.js";

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** What shows instead of a crashed tree. Left out: the kit's recovery card. */
  fallback?: ReactNode | ((p: { error: Error; reset: () => void }) => ReactNode);
  /** Report it (a logger, the app's error reports). Default console.error. */
  onError?: (error: Error, info: ErrorInfo) => void;
  /** When any of these change, a crashed tree tries again (a route, an id). */
  resetKeys?: readonly unknown[];
  title?: ReactNode;
  /** Default: "The app hit an error it couldn't recover from. Trying again or reloading usually fixes it." */
  message?: ReactNode;
  /** Offers "Clear saved data and reload" (stale saved data that crashes every render): clear it, then the page reloads. */
  onClearData?: () => void;
  clearLabel?: ReactNode;
  /** Fill the screen (the app's outermost boundary) or sit in place (one panel). Default true. */
  fullScreen?: boolean;
  className?: string;
}

interface State {
  error: Error | null;
  keys: readonly unknown[] | undefined;
}

const changed = (a: readonly unknown[] = [], b: readonly unknown[] = []) => a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));

/** Last line of defence: a render crash gets a recovery card (Try again, Reload, optionally Clear saved data) instead of a blank page. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  state: State = { error: null, keys: this.props.resetKeys };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: ErrorBoundaryProps, state: State): Partial<State> | null {
    if (state.error && changed(props.resetKeys, state.keys)) return { error: null, keys: props.resetKeys };
    if (changed(props.resetKeys, state.keys)) return { keys: props.resetKeys };
    return null;
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (this.props.onError) this.props.onError(error, info);
    else console.error("Unrecoverable render error", error, info.componentStack);
  }

  reset = (): void => this.setState({ error: null });

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { fallback, title = "Something went wrong", message, onClearData, clearLabel = "Clear saved data and reload", fullScreen = true, className } = this.props;
    if (typeof fallback === "function") return fallback({ error, reset: this.reset });
    if (fallback !== undefined) return fallback;
    return (
      <div className={cx("ui-crash", fullScreen && "ui-crash--screen", className)} role="alert">
        <div className="ui-crash__card">
          <strong className="ui-crash__title">{title}</strong>
          <p className="ui-crash__text">{message ?? "The app hit an error it couldn't recover from. Trying again or reloading usually fixes it."}</p>
          {error.message && <pre className="ui-crash__error">{error.message}</pre>}
          <div className="ui-crash__actions">
            <Button variant="primary" onClick={this.reset}>
              Try again
            </Button>
            <Button onClick={() => window.location.reload()}>Reload</Button>
            {onClearData && (
              <Button
                variant="danger"
                onClick={() => {
                  onClearData();
                  window.location.reload();
                }}
              >
                {clearLabel}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
