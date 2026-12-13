import { Anchor, Mail, Settings, Ship } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";

const Header = () => {
  const { pathname } = useLocation();
  const isOutreach = pathname.startsWith("/outreach");

  return (
    <header className="ocean-gradient px-6 py-4 shadow-lg">
      <div className="max-w-7xl mx-auto flex items-center gap-6">
        <Link to="/" className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-primary-foreground/15 backdrop-blur-sm">
            <Anchor className="h-6 w-6 text-primary-foreground" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-primary-foreground tracking-tight">
              Maritime Tracker
            </h1>
            <p className="text-xs text-primary-foreground/70">
              Gemi Takip & Otomasyon
            </p>
          </div>
        </Link>

        <nav className="ml-auto flex items-center gap-1">
          <Link
            to="/"
            className={cn(
              "flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors",
              !isOutreach
                ? "bg-primary-foreground/20 text-primary-foreground"
                : "text-primary-foreground/70 hover:bg-primary-foreground/10 hover:text-primary-foreground",
            )}
          >
            <Ship className="h-4 w-4" /> Gemiler
          </Link>
          <Link
            to="/outreach"
            className={cn(
              "flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors",
              isOutreach
                ? "bg-primary-foreground/20 text-primary-foreground"
                : "text-primary-foreground/70 hover:bg-primary-foreground/10 hover:text-primary-foreground",
            )}
          >
            <Mail className="h-4 w-4" /> Mail Kuyruğu
          </Link>
          {/* Ayarlar sayfası sunucuda çalışır (React dışı), bu yüzden normal bağlantı */}
          <a
            href="/admin"
            className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition-colors text-primary-foreground/70 hover:bg-primary-foreground/10 hover:text-primary-foreground"
          >
            <Settings className="h-4 w-4" /> Ayarlar
          </a>
        </nav>
      </div>
    </header>
  );
};

export default Header;
