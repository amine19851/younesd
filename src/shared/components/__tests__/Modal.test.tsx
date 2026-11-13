import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { Modal } from '../Modal';

describe('Modal Component Accessibility and Interaction', () => {
  it('renders nothing when isOpen is false', () => {
    const { container } = render(
      <Modal isOpen={false} onClose={vi.fn()} title="عنوان النافذة">
        <div>محتوى النافذة</div>
      </Modal>
    );

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('renders dialog with accessibility attributes when isOpen is true', () => {
    render(
      <Modal isOpen={true} onClose={vi.fn()} title="نافذة التأكيد">
        <div>محتوى النافذة</div>
      </Modal>
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    const titleElement = screen.getByText('نافذة التأكيد');
    expect(titleElement).toBeInTheDocument();
    const titleId = titleElement.getAttribute('id');
    expect(titleId).toBeTruthy();
    expect(dialog).toHaveAttribute('aria-labelledby', titleId);
  });

  it('supports explicit ariaLabel override on dialog', () => {
    render(
      <Modal isOpen={true} onClose={vi.fn()} title="عنوان" ariaLabel="وصف مخصص للنافذة">
        <div>محتوى</div>
      </Modal>
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-label', 'وصف مخصص للنافذة');
  });

  it('provides close button with aria-label="إغلاق" and triggers onClose', () => {
    const handleClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={handleClose} title="نافذة اختبار">
        <div>محتوى</div>
      </Modal>
    );

    const closeBtn = screen.getByRole('button', { name: 'إغلاق' });
    expect(closeBtn).toBeInTheDocument();
    fireEvent.click(closeBtn);
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('triggers onClose when Escape key is pressed', () => {
    const handleClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={handleClose} title="نافذة اختبار">
        <div>محتوى</div>
      </Modal>
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it('does not trigger onClose on Escape when modal is closed', () => {
    const handleClose = vi.fn();
    render(
      <Modal isOpen={false} onClose={handleClose} title="نافذة اختبار">
        <div>محتوى</div>
      </Modal>
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(handleClose).not.toHaveBeenCalled();
  });

  it('stops propagation when clicking modal body so it does not trigger backdrop close', () => {
    const handleClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={handleClose} title="نافذة اختبار">
        <div data-testid="modal-content">محتوى داخلي</div>
      </Modal>
    );

    const content = screen.getByTestId('modal-content');
    fireEvent.click(content);
    expect(handleClose).not.toHaveBeenCalled();
  });
});
