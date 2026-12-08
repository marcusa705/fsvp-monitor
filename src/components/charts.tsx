"use client";
import { Bar, BarChart, Cell, PolarAngleAxis, RadialBar, RadialBarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const TIER_COLOR: Record<string, string> = { Low: "#059669", Medium: "#D97706", High: "#B91C1C", Critical: "#0F172A" };

export function RiskDistribution({ data }: { data: { tier: string; count: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
        <XAxis dataKey="tier" tickLine={false} axisLine={false} fontSize={12} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} />
        <Tooltip cursor={{ fill: "#F1F5F9" }} />
        <Bar dataKey="count" name="Suppliers" radius={[4, 4, 0, 0]}>{data.map((d) => <Cell key={d.tier} fill={TIER_COLOR[d.tier]} />)}</Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Semicircle gauge for a 0–100 risk score. */
export function RiskGauge({ score, tier }: { score: number; tier: string }) {
  return (
    <div className="relative h-40 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RadialBarChart innerRadius="70%" outerRadius="100%" data={[{ value: score }]} startAngle={180} endAngle={0} cy="80%">
          <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
          <RadialBar dataKey="value" cornerRadius={6} fill={TIER_COLOR[tier] ?? "#64748B"} background={{ fill: "#E2E8F0" }} />
        </RadialBarChart>
      </ResponsiveContainer>
      <div className="absolute inset-x-0 bottom-3 text-center">
        <div className="text-3xl font-bold" style={{ color: TIER_COLOR[tier] }}>{score.toFixed(1)}</div>
        <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{tier} risk</div>
      </div>
    </div>
  );
}

export function ShipmentHistory({ data }: { data: { month: string; kg: number; refused: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={11} />
        <YAxis tickLine={false} axisLine={false} fontSize={11} tickFormatter={(v) => `${Math.round(v / 1000)}t`} />
        <Tooltip formatter={(v, n) => (n === "kg" ? [`${Number(v).toLocaleString()} kg`, "Volume"] : [v, "Refused entries"])} />
        <Bar dataKey="kg" stackId="a" fill="#334155" radius={[4, 4, 0, 0]} />
        <Bar dataKey="refused" fill="#B91C1C" />
      </BarChart>
    </ResponsiveContainer>
  );
}
