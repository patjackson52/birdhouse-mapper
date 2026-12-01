import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { UndoToast } from '../UndoToast';

describe('UndoToast', () => {
  it('returns null when no pending', () => {
    const { container } = render(<UndoToast pending={null} onUndo={() => {}} onExpire={() => {}} />);
    expect(container.textContent).toBe('');
  });

  it('shows "Permanent in Ns" with rounded-up seconds', () => {
    const expiresAtMs = Date.now() + 5500;
    render(
      <UndoToast
        pending={{ updateId: 'u-1', undoToken: 't', expiresAtMs, update: null }}
        onUndo={() => {}}
        onExpire={() => {}}
      />
    );
    expect(screen.getByText(/Permanent in 6s/)).toBeInTheDocument();
  });

  it('calls onUndo when the Undo button is clicked', () => {
    const onUndo = vi.fn();
    render(
      <UndoToast
        pending={{ updateId: 'u-1', undoToken: 't', expiresAtMs: Date.now() + 8000, update: null }}
        onUndo={onUndo}
        onExpire={() => {}}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    expect(onUndo).toHaveBeenCalled();
  });

  it('keeps its token-free command visible while a publication fence hides public content', () => {
    const onUndo = vi.fn();
    render(<div data-testid="publication-fence" style={{ visibility: 'hidden' }}>
      <p>Public content stays hidden</p>
      <UndoToast pending={{ updateId: 'private-update-id', undoToken: 'private-undo-token', expiresAtMs: Date.now() + 8000, update: null }}
        onUndo={onUndo} onExpire={() => {}} />
    </div>);
    const toast = screen.getByText('Update deleted').closest('[role="status"]')!;
    expect(screen.getByTestId('publication-fence')).toHaveStyle({ visibility: 'hidden' });
    expect(getComputedStyle(screen.getByText('Public content stays hidden')).visibility).toBe('hidden');
    expect(getComputedStyle(toast).visibility).toBe('visible');
    expect(toast.textContent).not.toContain('private-update-id');
    expect(toast.textContent).not.toContain('private-undo-token');
    fireEvent.click(screen.getByText('Undo'));
    expect(onUndo).toHaveBeenCalledOnce();
  });

  it('fires onExpire after the deadline passes', () => {
    vi.useFakeTimers();
    const onExpire = vi.fn();
    render(
      <UndoToast
        pending={{ updateId: 'u-1', undoToken: 't', expiresAtMs: Date.now() + 200, update: null }}
        onUndo={() => {}}
        onExpire={onExpire}
      />
    );
    act(() => { vi.advanceTimersByTime(400); });
    expect(onExpire).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
