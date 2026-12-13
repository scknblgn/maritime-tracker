import { Ship, Anchor, Users, Mail } from "lucide-react";

interface StatsOverviewProps {
  vesselCount: number;
  messageCount: number;
}

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: React.ReactNode;
}

const StatCard = ({ title, value, subtitle, icon }: StatCardProps) => (
  <div className="stat-card">
    <div className="flex items-start justify-between">
      <div className="space-y-1">
        <p className="text-sm font-medium text-muted-foreground">{title}</p>
        <p className="text-2xl font-bold tracking-tight">{value}</p>
        {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      <div className="p-2.5 rounded-lg bg-ocean-light">
        {icon}
      </div>
    </div>
  </div>
);

const StatsOverview = ({ vesselCount = 0, messageCount = 0 }: StatsOverviewProps) => {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <StatCard
        title="Tespit Edilen Gemi"
        value={vesselCount}
        subtitle="Canlı takip"
        icon={<Ship className="h-5 w-5 text-ocean" />}
      />
      <StatCard
        title="AIS Mesajı"
        value={(messageCount ?? 0).toLocaleString("tr-TR")}
        subtitle="Son 1 saatte görülen gemi"
        icon={<Anchor className="h-5 w-5 text-ocean" />}
      />
      <StatCard
        title="Acenta/Armatör"
        value={0}
        subtitle="Kayıtlı"
        icon={<Users className="h-5 w-5 text-ocean" />}
      />
      <StatCard
        title="Gönderilen Mail"
        value={0}
        subtitle="Bu ay"
        icon={<Mail className="h-5 w-5 text-ocean" />}
      />
    </div>
  );
};

export default StatsOverview;
