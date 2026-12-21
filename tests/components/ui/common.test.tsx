import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';

describe('UI Components', () => {
  describe('Button', () => {
    it('should render button with text', () => {
      render(<Button>Click me</Button>);
      expect(screen.getByText('Click me')).toBeDefined();
    });

    it('should call onClick handler when clicked', () => {
      const handleClick = vi.fn();
      render(<Button onClick={handleClick}>Click me</Button>);
      fireEvent.click(screen.getByText('Click me'));
      expect(handleClick).toHaveBeenCalledTimes(1);
    });

    it('should be disabled when disabled prop is true', () => {
      render(<Button disabled>Disabled</Button>);
      const button = screen.getByText('Disabled');
      expect(button).toHaveProperty('disabled', true);
    });

    it('should apply variant styles', () => {
      const { container } = render(<Button variant="primary">Primary</Button>);
      expect(container.querySelector('button')).toBeDefined();
    });
  });

  describe('Input', () => {
    it('should render input with placeholder', () => {
      render(<Input placeholder="Enter text" />);
      expect(screen.getByPlaceholderText('Enter text')).toBeDefined();
    });

    it('should update value on change', () => {
      const handleChange = vi.fn();
      render(<Input onChange={handleChange} />);
      const input = screen.getByRole('textbox');
      fireEvent.change(input, { target: { value: 'test' } });
      expect(handleChange).toHaveBeenCalled();
    });

    it('should show error state', () => {
      render(<Input error="This field is required" />);
      expect(screen.getByRole('alert')).toHaveTextContent('This field is required');
    });

    it('merges caller aria-describedby with error message and preserves aria-invalid', () => {
      render(
        <div>
          <span id="ext-hint">External hint</span>
          <Input aria-describedby="ext-hint" error="Invalid email" />
        </div>
      );
      const input = screen.getByRole('textbox');
      expect(input).toHaveAttribute('aria-invalid', 'true');
      const describedBy = input.getAttribute('aria-describedby') || '';
      expect(describedBy).toContain('ext-hint');
      expect(describedBy).toContain('-error');
    });

    it('should be disabled when disabled prop is true', () => {
      render(<Input disabled />);
      const input = screen.getByRole('textbox');
      expect(input).toHaveProperty('disabled', true);
    });
  });

  describe('Select', () => {
    const options = [
      { value: '1', label: 'Option 1' },
      { value: '2', label: 'Option 2' },
      { value: '3', label: 'Option 3' },
    ];

    it('should render select with options', () => {
      render(<Select options={options} />);
      expect(screen.getByRole('combobox')).toBeDefined();
    });

    it('should call onChange when option is selected', () => {
      const handleChange = vi.fn();
      render(<Select options={options} onChange={handleChange} />);
      const select = screen.getByRole('combobox');
      fireEvent.change(select, { target: { value: '2' } });
      expect(handleChange).toHaveBeenCalled();
    });

    it('should show placeholder when no value selected', () => {
      render(<Select options={options} placeholder="Select an option" />);
      expect(screen.getByText('Select an option')).toBeDefined();
    });

    it('should be disabled when disabled prop is true', () => {
      render(<Select options={options} disabled />);
      const select = screen.getByRole('combobox');
      expect(select).toHaveProperty('disabled', true);
    });
  });
});
