import { teamText } from '@/content/meeting-1213';

export function PerformanceText({ personal }: { personal: string[] }) {
  return <div className="space-y-3 rounded-lg border border-[#dde1e7] bg-[#f8fafc] px-4 py-4 text-[13px] leading-7 text-[#4e5969]">
    {[personal, teamText].map(([title, ...lines]) => <div key={title}>
      <h4 className="font-semibold text-[#1d2129]">{title}</h4>
      {lines.map(line => <p key={line}>{line}</p>)}
    </div>)}
  </div>;
}
