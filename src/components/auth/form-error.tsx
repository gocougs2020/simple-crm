/** A form's error, above its fields. */
export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md border border-error-border bg-error-surface px-3 py-2 text-[13px] text-error">
      {message}
    </p>
  );
}
