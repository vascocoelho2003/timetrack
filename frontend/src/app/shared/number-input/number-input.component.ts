import { Component, Input, forwardRef } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

/**
 * Campo numérico com botões de incrementar/decrementar personalizados,
 * compatível com ngModel e formulários reativos.
 */
@Component({
  selector: 'app-number-input',
  standalone: true,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => NumberInputComponent),
      multi: true,
    },
  ],
  template: `
    <div class="num-wrap" [class.num-disabled]="disabled">
      <input
        type="number"
        [attr.min]="min"
        [attr.max]="max"
        [attr.step]="step"
        [placeholder]="placeholder"
        [disabled]="disabled"
        [value]="value ?? ''"
        (input)="onInput($event)"
        (blur)="onTouched()" />
      <div class="num-steppers">
        <button
          type="button"
          tabindex="-1"
          aria-label="Aumentar"
          [disabled]="disabled || atMax"
          (click)="stepBy(1)">
          <svg viewBox="0 0 10 6" aria-hidden="true">
            <path d="M1 5l4-4 4 4" />
          </svg>
        </button>
        <button
          type="button"
          tabindex="-1"
          aria-label="Diminuir"
          [disabled]="disabled || atMin"
          (click)="stepBy(-1)">
          <svg viewBox="0 0 10 6" aria-hidden="true">
            <path d="M1 1l4 4 4-4" />
          </svg>
        </button>
      </div>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .num-wrap {
        position: relative;
      }
      .num-wrap input {
        width: 100%;
        padding-right: 2.1rem;
      }
      .num-steppers {
        position: absolute;
        top: 4px;
        bottom: 4px;
        right: 4px;
        width: 1.6rem;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .num-steppers button {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        border: none;
        border-radius: 4px;
        background: transparent;
        color: var(--muted);
        cursor: pointer;
        transition:
          background 0.15s,
          color 0.15s;
      }
      .num-steppers button:hover:not(:disabled) {
        background: var(--bg);
        color: var(--primary);
      }
      .num-steppers button:disabled {
        opacity: 0.35;
        cursor: not-allowed;
      }
      .num-steppers svg {
        width: 10px;
        height: 6px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.8;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
    `,
  ],
})
export class NumberInputComponent implements ControlValueAccessor {
  @Input() min: number | null = null;
  @Input() max: number | null = null;
  @Input() step = 1;
  @Input() placeholder = '';

  value: number | null = null;
  disabled = false;

  private onChange: (value: number | null) => void = () => {};
  onTouched: () => void = () => {};

  get atMin() {
    return this.min != null && this.value != null && this.value <= this.min;
  }

  get atMax() {
    return this.max != null && this.value != null && this.value >= this.max;
  }

  writeValue(value: number | null): void {
    this.value =
      value === undefined || (value as unknown) === '' ? null : value;
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled = isDisabled;
  }

  onInput(event: Event) {
    const raw = (event.target as HTMLInputElement).value;
    this.value = raw === '' ? null : Number(raw);
    this.onChange(this.value);
  }

  stepBy(direction: 1 | -1) {
    const base = this.value ?? (direction === 1 ? (this.min ?? 0) - this.step : null);
    if (base == null) return;
    let next = base + direction * this.step;
    if (this.min != null) next = Math.max(this.min, next);
    if (this.max != null) next = Math.min(this.max, next);
    this.value = next;
    this.onChange(next);
    this.onTouched();
  }
}
