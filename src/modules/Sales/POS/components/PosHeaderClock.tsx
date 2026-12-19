import React, { useEffect, useState } from 'react';

export const ClockDisplay = React.memo(function ClockDisplay() {
  const [currentTime, setCurrentTime] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <span
      className="shrink-0 whitespace-nowrap text-slate-600 dark:text-slate-300 font-bold font-mono tabular-nums text-[13px] tracking-tight px-1"
      dir="ltr"
    >
      {currentTime.toLocaleTimeString('fr-DZ', { hour: '2-digit', minute: '2-digit' })}
    </span>
  );
});
