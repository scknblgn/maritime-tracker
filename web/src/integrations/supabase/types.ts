// Veritabanı tablolarının TypeScript tipleri (Supabase'den üretildi, sadeleştirildi).
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Table<Row, Insert, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

type VesselRow = {
  call_sign: string | null;
  company_address: string | null;
  company_phone: string | null;
  company_whatsapp: string | null;
  company_website: string | null;
  created_at: string | null;
  destination: string | null;
  dimension_a: number | null;
  dimension_b: number | null;
  dimension_c: number | null;
  dimension_d: number | null;
  doc_company: string | null;
  emails: Json | null;
  enriched_at: string | null;
  enrichment_error: string | null;
  enrichment_status: string | null;
  eta: string | null;
  first_seen_at: string | null;
  flag: string | null;
  id: string;
  imo: string | null;
  last_seen_at: string | null;
  manager: string | null;
  mmsi: string;
  name: string | null;
  owner: string | null;
  owner_country: string | null;
  ship_type: number | null;
  ship_type_name: string | null;
};

type OutreachRow = {
  error_message: string | null;
  id: string;
  imo: string | null;
  mmsi: string;
  recipient_company: string | null;
  recipient_email: string;
  resend_message_id: string | null;
  sent_at: string;
  status: string;
  vessel_name: string | null;
};

type SuppressionRow = {
  created_at: string;
  domain: string | null;
  email: string | null;
  id: string;
  notes: string | null;
  reason: string;
  source: string | null;
};

type CompanyRow = {
  id: string;
  normalized_name: string;
  display_name: string;
  country: string | null;
  website: string | null;
  domain: string | null;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  emails: Json;
  vessels: Json;
  source: string | null;
  last_crawled_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Database = {
  public: {
    Tables: {
      vessels: Table<VesselRow, Partial<VesselRow> & { mmsi: string }>;
      companies: Table<CompanyRow, Partial<CompanyRow> & { normalized_name: string; display_name: string }>;
      email_outreach_log: Table<
        OutreachRow,
        Partial<OutreachRow> & { mmsi: string; recipient_email: string }
      >;
      email_suppression: Table<SuppressionRow, Partial<SuppressionRow>>;
    };
    Views: { [_ in never]: never };
    Functions: { [_ in never]: never };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
