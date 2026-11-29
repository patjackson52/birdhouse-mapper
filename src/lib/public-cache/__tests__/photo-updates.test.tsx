import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PhotoViewer from '@/components/ui/PhotoViewer';
import { view } from './fixture';

vi.mock('@/lib/photos', () => ({ getPhotoUrl: (path: string) => '/public-fixture/' + path }));
afterEach(cleanup);
describe('original photo carousel during public updates', () => {
  it('keeps rendering when a publication removes the selected final photo', () => {
    const one = { ...view().rows.photos[0], caption: 'First photo' };
    const two = { ...one, id: '77777777-7777-4777-8777-777777777777', is_primary: false, caption: 'Second photo', storage_path: 'second.jpg' };
    const { rerender } = render(<PhotoViewer photos={[one, two]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }));
    expect(screen.getByRole('img', { name: 'Second photo' })).toBeVisible();
    rerender(<PhotoViewer photos={[one]} />);
    expect(screen.getByRole('img', { name: 'First photo' })).toBeVisible();
    rerender(<PhotoViewer photos={[]} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
  it('retries a replaced image after an earlier load failed without requiring navigation', () => {
    const photo = { ...view().rows.photos[0], caption: 'Public photo' };
    const { rerender } = render(<PhotoViewer photos={[photo]} />);
    fireEvent.error(screen.getByRole('img', { name: 'Public photo' }));
    expect(screen.getByText('Photo unavailable')).toBeVisible();
    rerender(<PhotoViewer photos={[{ ...photo, storage_path: 'replacement.jpg' }]} />);
    expect(screen.getByRole('img', { name: 'Public photo' })).toHaveAttribute('src', '/public-fixture/replacement.jpg');
  });
});
