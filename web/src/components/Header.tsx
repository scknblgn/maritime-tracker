import { BarChart3, Building2, Mail, MessageCircle, Radar, Settings, Waves } from "lucide-react";
import { Link, NavLink } from "react-router-dom";

export default function Header() {
  return (
    <header className="mast">
      <div className="wrap">
        <Link to="/" className="brand">
          <Waves size={32} strokeWidth={2.6} /> SB Marine
        </Link>
        <nav aria-label="Ana menü">
          <NavLink to="/">
            <Radar />Gemi takibi
          </NavLink>
          <NavLink to="/companies">
            <Building2 />Firmalar
          </NavLink>
          <NavLink to="/outreach">
            <Mail />E-posta
          </NavLink>
          <NavLink to="/whatsapp">
            <MessageCircle />WhatsApp
          </NavLink>
          <NavLink to="/reports">
            <BarChart3 />Raporlar
          </NavLink>
          <a href="/admin">
            <Settings />Ayarlar
          </a>
        </nav>
        <span className="monogram">SB</span>
      </div>
    </header>
  );
}
