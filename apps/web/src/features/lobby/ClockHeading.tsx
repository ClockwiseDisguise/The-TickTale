export function ClockHeading({ className }: { className?: string }) {
  return <h1 className={className ? `clock-heading ${className}` : 'clock-heading'}>
    <span className="clock-heading__lead">钟声浸染鲜红，</span><br />
    <span className="clock-heading__end">故事开场</span>
  </h1>;
}
