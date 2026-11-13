import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import '@testing-library/jest-dom';
import { Card, CardHeader, CardBody } from '../Card';

describe('Card Component Structure and Styling', () => {
  it('renders Card container with content and base classes', () => {
    render(
      <Card data-testid="test-card" className="custom-card-class">
        <span>محتوى البطاقة</span>
      </Card>
    );

    const card = screen.getByTestId('test-card');
    expect(card).toBeInTheDocument();
    expect(card.className).toContain('bg-white');
    expect(card.className).toContain('text-slate-900');
    expect(card.className).toContain('rounded-3xl');
    expect(card.className).toContain('custom-card-class');
    expect(screen.getByText('محتوى البطاقة')).toBeInTheDocument();
  });

  it('renders CardHeader with border and background styling', () => {
    render(
      <CardHeader data-testid="test-header">
        <h3>عنوان البطاقة</h3>
      </CardHeader>
    );

    const header = screen.getByTestId('test-header');
    expect(header).toBeInTheDocument();
    expect(header.className).toContain('border-b');
    expect(header.className).toContain('border-slate-200/80');
    expect(screen.getByText('عنوان البطاقة')).toBeInTheDocument();
  });

  it('renders CardBody with padding', () => {
    render(
      <CardBody data-testid="test-body">
        <p>نص الجسم</p>
      </CardBody>
    );

    const body = screen.getByTestId('test-body');
    expect(body).toBeInTheDocument();
    expect(body.className).toContain('p-6');
    expect(screen.getByText('نص الجسم')).toBeInTheDocument();
  });
});
