import Header from "@/components/Header";
import StatsOverview from "@/components/StatsOverview";
import VesselTable from "@/components/VesselTable";
import ActivityFeed from "@/components/ActivityFeed";
import { useVessels } from "@/hooks/useVessels";

const Index = () => {
  const { vessels, status, vesselCount, messageCount, startCollection, refreshVessels } = useVessels();

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <StatsOverview vesselCount={vesselCount} messageCount={messageCount} />
        <ActivityFeed
          status={status}
          vesselCount={vesselCount}
          messageCount={messageCount}
          onStartCollection={() => startCollection()}
          onRefresh={refreshVessels}
        />
        <VesselTable vessels={vessels} onRefresh={refreshVessels} />
      </main>
    </div>
  );
};

export default Index;
