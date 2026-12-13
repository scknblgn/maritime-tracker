import { Activity, Wifi, Play, Loader2, RefreshCw, CheckCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ConnectionStatus } from "@/hooks/useVessels";

interface ActivityFeedProps {
  status: ConnectionStatus;
  vesselCount: number;
  messageCount?: number;
  onStartCollection: () => void;
  onRefresh: () => void;
}

const statusConfig: Record<ConnectionStatus, { label: string; className: string }> = {
  idle: { label: "Hazır", className: "bg-muted text-muted-foreground" },
  collecting: { label: "Taranıyor...", className: "bg-warning-light text-warning border-warning/20" },
  done: { label: "Tamamlandı", className: "bg-success-light text-success border-success/20" },
  error: { label: "Hata", className: "bg-destructive/10 text-destructive border-destructive/20" },
};

const ActivityFeed = ({ status, vesselCount, messageCount = 0, onStartCollection, onRefresh }: ActivityFeedProps) => {
  const cfg = statusConfig[status] || statusConfig.idle;

  return (
    <div className="bg-card border border-border rounded-xl shadow-sm">
      <div className="px-5 py-4 border-b border-border flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Activity className="h-5 w-5 text-ocean" />
          <h2 className="font-semibold text-base">AIS Veri Toplama</h2>
        </div>
        <Badge className={`${cfg.className} gap-1.5`} variant="outline">
          {status === "collecting" ? <Loader2 className="h-3 w-3 animate-spin" /> :
           status === "done" ? <CheckCircle className="h-3 w-3" /> :
           <Wifi className="h-3 w-3" />}
          {cfg.label}
        </Badge>
      </div>

      <div className="p-5 space-y-4">
        <Button
          onClick={onStartCollection}
          disabled={status === "collecting"}
          className="w-full ocean-gradient gap-2 text-primary-foreground hover:opacity-90"
        >
          {status === "collecting" ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Güncelleniyor...
            </>
          ) : (
            <>
              <Play className="h-4 w-4" />
              Şimdi Güncelle
            </>
          )}
        </Button>

        <div className="grid grid-cols-2 gap-2">
          <div className="bg-muted/50 rounded-lg p-3 text-center">
            <p className="text-xl font-bold">{vesselCount}</p>
            <p className="text-xs text-muted-foreground">Kayıtlı Gemi</p>
          </div>
          <div className="bg-muted/50 rounded-lg p-3 text-center">
            <p className="text-xl font-bold">{messageCount}</p>
            <p className="text-xs text-muted-foreground">Son 1 saatte görülen</p>
          </div>
        </div>

        <div className="border-t border-border pt-3 space-y-2">
          <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Otomatik Toplama</h3>
          <p className="text-xs text-muted-foreground">
            Sunucu AIS Stream'i <strong>7/24</strong> dinler ve Türkiye sularındaki gemileri anında kaydeder. Bu sayfa dakikada bir kendini yeniler.
          </p>
          <p className="text-xs text-muted-foreground">
            "Şimdi Güncelle" tabloyu beklemeden yeniler.
          </p>
        </div>
      </div>
    </div>
  );
};

export default ActivityFeed;
