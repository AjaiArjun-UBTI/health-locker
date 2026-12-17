export type Member = {
  id: string;
  owner_id: string;
  name: string;
  created_at: string;
};

export type ReportType = 'prescription' | 'lab-report' | 'other';

export type Report = {
  id: string;
  owner_id: string;
  person_id: string;
  report_date: string;
  report_type: ReportType;
  file_name: string;
  storage_path: string;
  mime_type: string;
  file_size: number;
  created_at: string;
};

export type Database = {
  public: {
    Tables: {
      locker_family_members: {
        Row: Member;
        Insert: Pick<Member, 'owner_id' | 'name'> & Partial<Pick<Member, 'id' | 'created_at'>>;
        Update: Partial<Member>;
        Relationships: [];
      };
      locker_reports: {
        Row: Report;
        Insert: Omit<Report, 'created_at'> & { created_at?: string };
        Update: Partial<Report>;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: { [_ in never]: never };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
