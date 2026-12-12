import { Component, type ReactNode } from "react";
import { Button } from "./UI";
import { clearAllLocalData } from "../lib/core/storage";

interface Props {
  children: ReactNode;
  scope?: string;
}
interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };
  static getDerivedStateFromError(error: Error): State {
    return { error };
  }
  componentDidCatch(error: Error): void {
    console.error("[Mapa2]", error.message);
  }
  render(): ReactNode {
    if (this.state.error) {
      const msg = this.state.error.message.includes("Maximum update depth")
        ? "Zapętlony stan (React #185). Wyczyść dane lokalne i odśwież."
        : this.state.error.message;
      return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#0b1220] p-6 text-center text-slate-100">
          <p className="text-lg2 font-bold">Coś poszło nie tak</p>
          <p className="max-w-md text-mini text-slate-400">{msg}</p>
          <div className="flex gap-2">
            <Button onClick={() => this.setState({ error: null })}>Ponów</Button>
            <Button variant="secondary" onClick={() => location.reload()}>
              Wczytaj od nowa
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                clearAllLocalData();
                location.reload();
              }}
            >
              Wyczyść dane lokalne
            </Button>
          </div>
          <Button
            variant="ghost"
            onClick={() =>
              void navigator.clipboard
                ?.writeText(String(this.state.error?.stack || this.state.error?.message))
                .catch(() => undefined)
            }
          >
            Kopiuj raport
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}
