// An empty panel or body says one plain sentence and offers one button, in the
// same quiet voice as the Recent row's "Swatches you use show up here".
export function EmptyHint({ children, action = null, testId, className = '', ...rest }) {
  return (
    <div className={`lw-empty${className ? ` ${className}` : ''}`} data-testid={testId} {...rest}>
      <span className="lw-empty-text">{children}</span>
      {action && (
        <button type="button" className="lw-empty-action" data-testid={action.testId} title={action.title} onClick={action.onClick}>{action.label}</button>
      )}
    </div>
  );
}
