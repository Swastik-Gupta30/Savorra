import { Component, type ReactNode } from 'react';
import { Button } from './controls';

/** If a screen breaks, say so and offer a way on, instead of leaving the page empty. */
export class SafetyNet extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="page" role="alert">
        <h1>This page broke</h1>
        <p className="lead">
          That is our mistake, not yours. Your cart and orders are safe on the server.
        </p>
        <Button look="primary" onClick={() => window.location.reload()}>
          Load it again
        </Button>
      </main>
    );
  }
}
