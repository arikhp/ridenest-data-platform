import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { CityRevenueRow, DailyRow, FleetRow, MaintenanceRow, MonthlyRow, RetentionRow } from "./api";
import { dayShort, dec1, eur, eurCompact, monthShort, num, pct } from "./format";
import { C, CITY_COLOR, CITY_NAME, RETENTION_COLORS } from "./theme";

const axis = { stroke: C.axis, fontSize: 12, tickLine: false, axisLine: false } as const;
const tip = { contentStyle: { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--text)" }, labelStyle: { color: "var(--muted)" } };

export function DailyTrend({ rows }: { rows: DailyRow[] }) {
  return (
    <ResponsiveContainer width="100%" height={280}>
      <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={C.primary} stopOpacity={0.35} />
            <stop offset="100%" stopColor={C.primary} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="date_day" tickFormatter={dayShort} {...axis} minTickGap={24} />
        <YAxis yAxisId="eur" tickFormatter={eurCompact} {...axis} width={56} />
        <YAxis yAxisId="trips" orientation="right" tickFormatter={num} {...axis} width={44} />
        <Tooltip {...tip} labelFormatter={(l) => dayShort(String(l))} formatter={(v: number, n) => (n === "Collected revenue" ? eur(v) : num(v))} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Area isAnimationActive={false} yAxisId="eur" type="monotone" dataKey="collected_eur" name="Collected revenue" stroke={C.primary} fill="url(#rev)" strokeWidth={2} />
        <Line isAnimationActive={false} yAxisId="trips" type="monotone" dataKey="trips" name="Trips" stroke={C.accent} strokeWidth={2} dot={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function RevenueByCity({ rows }: { rows: CityRevenueRow[] }) {
  const data = rows.map((r) => ({ ...r, name: CITY_NAME[r.city_code] ?? r.city_code }));
  return (
    <ResponsiveContainer width="100%" height={280}>
      <BarChart data={data} layout="vertical" margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
        <CartesianGrid stroke={C.grid} horizontal={false} />
        <XAxis type="number" tickFormatter={eurCompact} {...axis} />
        <YAxis type="category" dataKey="name" {...axis} width={72} />
        <Tooltip {...tip} formatter={(v: number) => eur(v)} cursor={{ fill: "var(--hover)" }} />
        <Bar isAnimationActive={false} dataKey="collected_eur" name="Collected revenue" radius={[0, 6, 6, 0]} barSize={26}>
          {data.map((r) => <Cell key={r.city_code} fill={CITY_COLOR[r.city_code] ?? C.primary} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function MonthlyRevenue({ rows }: { rows: MonthlyRow[] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="month_start" tickFormatter={monthShort} {...axis} />
        <YAxis tickFormatter={eurCompact} {...axis} width={56} />
        <Tooltip {...tip} labelFormatter={(l) => monthShort(String(l))} formatter={(v: number, n) => (n === "Collected revenue" ? eur(v) : num(v))} cursor={{ fill: "var(--hover)" }} />
        <Bar isAnimationActive={false} dataKey="collected_eur" name="Collected revenue" radius={[6, 6, 0, 0]} maxBarSize={56}>
          {rows.map((r) => <Cell key={r.month_start} fill={r.days_with_trips < 28 ? C.primarySoft : C.primary} stroke={C.primary} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function FleetEfficiency({ rows }: { rows: FleetRow[] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="date_day" tickFormatter={dayShort} {...axis} minTickGap={24} />
        <YAxis yAxisId="tvd" tickFormatter={dec1} {...axis} width={40} />
        <YAxis yAxisId="util" orientation="right" tickFormatter={(v) => pct(v, 1)} {...axis} width={48} />
        <Tooltip {...tip} labelFormatter={(l) => dayShort(String(l))} formatter={(v: number, n) => (n === "Utilization" ? pct(v) : dec1(v))} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        <Line isAnimationActive={false} yAxisId="tvd" type="monotone" dataKey="trips_per_deployable_vehicle" name="Trips per vehicle" stroke={C.primary} strokeWidth={2} dot={false} />
        <Line isAnimationActive={false} yAxisId="util" type="monotone" dataKey="avg_utilization_pct" name="Utilization" stroke={C.accent} strokeWidth={2} dot={false} strokeDasharray="5 4" />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

const ISSUE_LABEL = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export function MaintenanceByIssue({ rows }: { rows: MaintenanceRow[] }) {
  const data = rows.map((r) => ({ ...r, label: ISSUE_LABEL(r.issue) }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(220, data.length * 34)}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 8 }}>
        <CartesianGrid stroke={C.grid} horizontal={false} />
        <XAxis type="number" tickFormatter={eurCompact} {...axis} />
        <YAxis type="category" dataKey="label" {...axis} width={110} />
        <Tooltip {...tip} cursor={{ fill: "var(--hover)" }} formatter={(v: number, n) => (n === "Repair cost" ? eur(v) : num(v))} />
        <Bar isAnimationActive={false} dataKey="total_cost_eur" name="Repair cost" fill={C.primary} radius={[0, 6, 6, 0]} barSize={18} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function RetentionCurves({ rows }: { rows: RetentionRow[] }) {
  const cohorts = [...new Set(rows.map((r) => r.cohort_month))];
  const months = [...new Set(rows.map((r) => r.months_since_first_trip))].sort((a, b) => a - b);
  const data = months.map((m) => {
    const point: Record<string, number> = { month: m };
    for (const r of rows) if (r.months_since_first_trip === m) point[r.cohort_month] = r.retention_rate;
    return point;
  });
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis dataKey="month" tickFormatter={(m) => `M${m}`} {...axis} />
        <YAxis tickFormatter={(v) => pct(v, 0)} {...axis} width={44} domain={[0, 1]} />
        <Tooltip {...tip} labelFormatter={(m) => `Month ${m} after first trip`} formatter={(v: number) => pct(v)} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} formatter={(c) => `Cohort ${monthShort(String(c))}`} />
        {cohorts.map((c, i) => <Line isAnimationActive={false} key={c} type="monotone" dataKey={c} stroke={RETENTION_COLORS[i % RETENTION_COLORS.length]} strokeWidth={2} dot={{ r: 2 }} connectNulls />)}
      </LineChart>
    </ResponsiveContainer>
  );
}
