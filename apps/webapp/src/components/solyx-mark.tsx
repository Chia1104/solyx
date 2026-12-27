export function SolyxMark({ className }: { className: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className={className}
      fill="currentColor">
      <path d="M1 11a11 11 0 0 1 22 0H1Z" />
      <path d="M1 13h22a11 11 0 0 1-22 0Z" opacity=".55" />
    </svg>
  );
}
