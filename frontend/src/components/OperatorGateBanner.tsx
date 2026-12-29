interface OperatorGateBannerProps {
  message: string;
  buttonLabel?: string;
  role?: 'alert' | 'status';
  flush?: boolean;
  onRequestPin: () => void;
}

export function OperatorGateBanner({
  message,
  buttonLabel = 'Ingresar PIN',
  role = 'status',
  flush = false,
  onRequestPin,
}: OperatorGateBannerProps) {
  return (
    <div
      className={`operator-gate-banner ${
        flush ? 'operator-gate-banner--flush' : ''
      }`}
      role={role}
    >
      <span>{message}</span>
      <button
        type="button"
        className="btn btn--warning btn--sm"
        onClick={onRequestPin}
      >
        {buttonLabel}
      </button>
    </div>
  );
}
