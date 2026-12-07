"use client";

import {
  Description,
  FieldError,
  Input,
  Label,
  TextField,
} from "@heroui/react";

export function AuthField({
  label,
  name,
  value,
  onChange,
  error,
  description,
  type = "text",
  placeholder,
  autoComplete,
  required = true,
  spellCheck,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  description?: string;
  type?: "text" | "password" | "email";
  placeholder?: string;
  autoComplete?: string;
  required?: boolean;
  spellCheck?: boolean;
}) {
  return (
    <TextField
      fullWidth
      aria-label={label}
      isInvalid={Boolean(error)}
      isRequired={required}
      value={value}
      onChange={onChange}
    >
      <Label className="text-sm font-medium text-slate-700">{label}</Label>
      <Input
        name={name}
        type={type}
        placeholder={placeholder}
        autoComplete={autoComplete}
        spellCheck={spellCheck}
        fullWidth
      />
      {description ? <Description>{description}</Description> : null}
      {error ? (
        <div role="alert">
          <FieldError>{error}</FieldError>
        </div>
      ) : null}
    </TextField>
  );
}

export function focusAuthField(form: HTMLFormElement, name: string) {
  const field = form.elements.namedItem(name);
  if (field instanceof HTMLElement) field.focus();
}

export function focusAuthError(form: HTMLFormElement) {
  window.requestAnimationFrame(() => {
    const target = form.querySelector<HTMLElement>(
      "[aria-invalid='true'], [role='alert']",
    );
    target?.focus();
  });
}
