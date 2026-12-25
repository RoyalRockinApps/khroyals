// Generated with Supabase CLI from all local migrations; see DEVELOPING.md.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      absence_reports: {
        Row: { at_time: string | null; created_at: string; doctor_note: string | null; doctor_note_at: string | null; ends_on: string; id: string; kind: string; note: string; reason: string; reported_by: string | null; seen_at: string | null; seen_by: string | null; starts_on: string; status: string; student_id: string }
        Insert: { at_time?: string | null; created_at?: string; doctor_note?: string | null; doctor_note_at?: string | null; ends_on: string; id?: string; kind: string; note?: string; reason: string; reported_by?: string | null; seen_at?: string | null; seen_by?: string | null; starts_on: string; status?: string; student_id: string }
        Update: { at_time?: string | null; created_at?: string; doctor_note?: string | null; doctor_note_at?: string | null; ends_on?: string; id?: string; kind?: string; note?: string; reason?: string; reported_by?: string | null; seen_at?: string | null; seen_by?: string | null; starts_on?: string; status?: string; student_id?: string }
        Relationships: []
      }
      announcement_views: {
        Row: { announcement_id: string; closed_at: string | null; seen_at: string; tapped_at: string | null; user_id: string }
        Insert: { announcement_id: string; closed_at?: string | null; seen_at?: string; tapped_at?: string | null; user_id: string }
        Update: { announcement_id?: string; closed_at?: string | null; seen_at?: string; tapped_at?: string | null; user_id?: string }
        Relationships: []
      }
      announcements: {
        Row: { audience: Json; audience_label: string; body: string; cancelled_at: string | null; created_at: string; created_by: string | null; id: string; link: string | null; push: boolean; reach: number | null; send_at: string; sent_at: string | null; splash: boolean; splash_button: string; splash_ends_on: string | null; splash_headline: string; splash_image: string | null; splash_photo: string | null; splash_starts_on: string | null; splash_template: string | null; splash_text: string; title: string; urgent: boolean }
        Insert: { audience: Json; audience_label?: string; body?: string; cancelled_at?: string | null; created_at?: string; created_by?: string | null; id?: string; link?: string | null; push?: boolean; reach?: number | null; send_at?: string; sent_at?: string | null; splash?: boolean; splash_button?: string; splash_ends_on?: string | null; splash_headline?: string; splash_image?: string | null; splash_photo?: string | null; splash_starts_on?: string | null; splash_template?: string | null; splash_text?: string; title: string; urgent?: boolean }
        Update: { audience?: Json; audience_label?: string; body?: string; cancelled_at?: string | null; created_at?: string; created_by?: string | null; id?: string; link?: string | null; push?: boolean; reach?: number | null; send_at?: string; sent_at?: string | null; splash?: boolean; splash_button?: string; splash_ends_on?: string | null; splash_headline?: string; splash_image?: string | null; splash_photo?: string | null; splash_starts_on?: string | null; splash_template?: string | null; splash_text?: string; title?: string; urgent?: boolean }
        Relationships: []
      }
      academies: {
        Row: { id: string; max_grade: number; min_grade: number; name: string; position: number }
        Insert: { id: string; max_grade: number; min_grade: number; name: string; position?: number }
        Update: { id?: string; max_grade?: number; min_grade?: number; name?: string; position?: number }
        Relationships: []
      }
      board_chat_messages: {
        Row: { author_id: string; board_id: string; body: string; created_at: string; id: string; files: Json }
        Insert: { author_id: string; board_id: string; body: string; created_at?: string; id?: string }
        Update: { author_id?: string; board_id?: string; body?: string; created_at?: string; id?: string }
        Relationships: []
      }
      board_editors: {
        Row: { board_id: string; user_id: string }
        Insert: { board_id: string; user_id: string }
        Update: { board_id?: string; user_id?: string }
        Relationships: []
      }
      board_items: {
        Row: { author_id: string | null; board_id: string; body: string; color: string; created_at: string; id: string; image: string | null; kind: string; position: number }
        Insert: { author_id?: string | null; board_id: string; body?: string; color?: string; created_at?: string; id?: string; image?: string | null; kind: string; position?: number }
        Update: { author_id?: string | null; board_id?: string; body?: string; color?: string; created_at?: string; id?: string; image?: string | null; kind?: string; position?: number }
        Relationships: []
      }
      board_posts: {
        Row: { author_id: string | null; board_id: string; body: string; created_at: string; id: string; pinned: boolean; title: string; updated_at: string }
        Insert: { author_id?: string | null; board_id: string; body: string; created_at?: string; id?: string; pinned?: boolean; title?: string; updated_at?: string }
        Update: { author_id?: string | null; board_id?: string; body?: string; created_at?: string; id?: string; pinned?: boolean; title?: string; updated_at?: string }
        Relationships: []
      }
      boards: {
        Row: { academy_id: string | null; album_id: string | null; background: string; border: string; byline: string; created_at: string; id: string; teacher_id: string | null; title: string; updated_at: string }
        Insert: { academy_id?: string | null; album_id?: string | null; background?: string; border?: string; byline?: string; created_at?: string; id?: string; teacher_id?: string | null; title?: string; updated_at?: string }
        Update: { academy_id?: string | null; album_id?: string | null; background?: string; border?: string; byline?: string; created_at?: string; id?: string; teacher_id?: string | null; title?: string; updated_at?: string }
        Relationships: []
      }
      admin_roles: {
        Row: {
          created_at: string
          description: string
          id: string
          is_system: boolean
          name: string
          permissions: string[]
        }
        Insert: {
          created_at?: string
          description?: string
          id: string
          is_system?: boolean
          name: string
          permissions?: string[]
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          is_system?: boolean
          name?: string
          permissions?: string[]
        }
        Relationships: []
      }
      assignment_files: {
        Row: {
          assignment_id: string
          created_at: string
          id: string
          mime_type: string
          name: string
          path: string
          size_bytes: number
          student_id: string
        }
        Insert: {
          assignment_id: string
          created_at?: string
          id?: string
          mime_type: string
          name: string
          path: string
          size_bytes: number
          student_id: string
        }
        Update: {
          assignment_id?: string
          created_at?: string
          id?: string
          mime_type?: string
          name?: string
          path?: string
          size_bytes?: number
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignment_files_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_files_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_done: {
        Row: {
          assignment_id: string
          done_at: string
          student_id: string
        }
        Insert: {
          assignment_id: string
          done_at?: string
          student_id: string
        }
        Update: {
          assignment_id?: string
          done_at?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignment_done_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_done_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_rules: {
        Row: {
          assign_as: string
          grades: number[] | null
          group_id: string
          id: string
          include_guardians_as: string | null
          roster_ids: string[] | null
          school_roles: string[] | null
        }
        Insert: {
          assign_as: string
          grades?: number[] | null
          group_id: string
          id?: string
          include_guardians_as?: string | null
          roster_ids?: string[] | null
          school_roles?: string[] | null
        }
        Update: {
          assign_as?: string
          grades?: number[] | null
          group_id?: string
          id?: string
          include_guardians_as?: string | null
          roster_ids?: string[] | null
          school_roles?: string[] | null
        }
        Relationships: [
          {
            foreignKeyName: "assignment_rules_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      assignments: {
        Row: {
          created_at: string
          details: string
          due_on: string | null
          id: string
          owner_id: string
          roster_id: string | null
          title: string
        }
        Insert: {
          created_at?: string
          details?: string
          due_on?: string | null
          id?: string
          owner_id: string
          roster_id?: string | null
          title: string
        }
        Update: {
          created_at?: string
          details?: string
          due_on?: string | null
          id?: string
          owner_id?: string
          roster_id?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignments_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_roster_id_fkey"
            columns: ["roster_id"]
            isOneToOne: false
            referencedRelation: "rosters"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          at: string
          detail: Json | null
          group_id: string | null
          id: number
          target_id: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          at?: string
          detail?: Json | null
          group_id?: string | null
          id?: never
          target_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          at?: string
          detail?: Json | null
          group_id?: string | null
          id?: never
          target_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_log_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      carline_on_way: {
        Row: {
          day: string
          driver_id: string
          eta: string
          id: string
          source: string
          started_at: string
          student_id: string
          updated_at: string
          vehicle: Json | null
        }
        Insert: {
          day?: string
          driver_id: string
          eta: string
          id?: string
          source: string
          started_at?: string
          student_id: string
          updated_at?: string
          vehicle?: Json | null
        }
        Update: {
          day?: string
          driver_id?: string
          eta?: string
          id?: string
          source?: string
          started_at?: string
          student_id?: string
          updated_at?: string
          vehicle?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "carline_on_way_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "carline_on_way_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      carline_pickups: {
        Row: {
          arrived_at: string
          day: string
          distance_m: number | null
          guardian_id: string | null
          id: string
          picked_up_at: string | null
          picked_up_by: string | null
          status: string
          student_id: string
          vehicle: Json | null
          via: string
        }
        Insert: {
          arrived_at?: string
          day?: string
          distance_m?: number | null
          guardian_id?: string | null
          id?: string
          picked_up_at?: string | null
          picked_up_by?: string | null
          status?: string
          student_id: string
          vehicle?: Json | null
          via?: string
        }
        Update: {
          arrived_at?: string
          day?: string
          distance_m?: number | null
          guardian_id?: string | null
          id?: string
          picked_up_at?: string | null
          picked_up_by?: string | null
          status?: string
          student_id?: string
          vehicle?: Json | null
          via?: string
        }
        Relationships: [
          {
            foreignKeyName: "carline_pickups_guardian_id_fkey"
            columns: ["guardian_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "carline_pickups_picked_up_by_fkey"
            columns: ["picked_up_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "carline_pickups_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      comments: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          id: string
          is_answer: boolean
          parent_comment_id: string | null
          post_id: string
          score: number
          status: string
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          is_answer?: boolean
          parent_comment_id?: string | null
          post_id: string
          score?: number
          status?: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          is_answer?: boolean
          parent_comment_id?: string | null
          post_id?: string
          score?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "comments_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_parent_comment_id_fkey"
            columns: ["parent_comment_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      critical_alert_responses: {
        Row: {
          accuracy_m: number | null
          bssid: string | null
          lat: number | null
          lng: number | null
          located_at: string | null
          location_error: string | null
          ssid: string | null
          alert_id: string
          note: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          accuracy_m?: number | null
          bssid?: string | null
          lat?: number | null
          lng?: number | null
          located_at?: string | null
          location_error?: string | null
          ssid?: string | null
          alert_id: string
          note?: string | null
          status: string
          updated_at?: string
          user_id: string
        }
        Update: {
          accuracy_m?: number | null
          bssid?: string | null
          lat?: number | null
          lng?: number | null
          located_at?: string | null
          location_error?: string | null
          ssid?: string | null
          alert_id?: string
          note?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "critical_alert_responses_alert_id_fkey"
            columns: ["alert_id"]
            isOneToOne: false
            referencedRelation: "critical_alerts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "critical_alert_responses_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      critical_alerts: {
        Row: {
          body: string
          created_at: string
          created_by: string | null
          end_note: string | null
          ended_at: string | null
          ended_by: string | null
          id: string
          kind: string
          title: string
        }
        Insert: {
          body?: string
          created_at?: string
          created_by?: string | null
          end_note?: string | null
          ended_at?: string | null
          ended_by?: string | null
          id?: string
          kind: string
          title: string
        }
        Update: {
          body?: string
          created_at?: string
          created_by?: string | null
          end_note?: string | null
          ended_at?: string | null
          ended_by?: string | null
          id?: string
          kind?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "critical_alerts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "critical_alerts_ended_by_fkey"
            columns: ["ended_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback: {
        Row: {
          area: string
          author_id: string
          created_at: string
          details: string
          device: string
          id: string
          kind: string
          priority: string | null
          reply: string
          status: string
          title: string
          triaged_by: string | null
          updated_at: string
          workshop_id: string | null
        }
        Insert: {
          area?: string
          author_id: string
          created_at?: string
          details?: string
          device?: string
          id?: string
          kind: string
          priority?: string | null
          reply?: string
          status?: string
          title: string
          triaged_by?: string | null
          updated_at?: string
          workshop_id?: string | null
        }
        Update: {
          area?: string
          author_id?: string
          created_at?: string
          details?: string
          device?: string
          id?: string
          kind?: string
          priority?: string | null
          reply?: string
          status?: string
          title?: string
          triaged_by?: string | null
          updated_at?: string
          workshop_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "feedback_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_triaged_by_fkey"
            columns: ["triaged_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feedback_workshop_id_fkey"
            columns: ["workshop_id"]
            isOneToOne: false
            referencedRelation: "feedback_workshops"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback_workshops: {
        Row: {
          created_at: string
          created_by: string | null
          description: string
          held_on: string | null
          id: string
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string
          held_on?: string | null
          id?: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string
          held_on?: string | null
          id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feedback_workshops_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      gallery_album_members: {
        Row: { added_at: string; album_id: string; removed_at: string | null; removed_by: string | null; user_id: string }
        Insert: { added_at?: string; album_id: string; removed_at?: string | null; removed_by?: string | null; user_id: string }
        Update: { added_at?: string; album_id?: string; removed_at?: string | null; removed_by?: string | null; user_id?: string }
        Relationships: []
      }
      gallery_albums: {
        Row: {
          calendar_event_id: string | null
          category_id: string | null
          created_at: string
          created_by: string | null
          description: string
          grade: number | null
          id: string
          school_year: number | null
          sport_id: string | null
          taken_on: string
          title: string
          visibility: string
          volunteer_event_id: string | null
        }
        Insert: {
          calendar_event_id?: string | null
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          description?: string
          grade?: number | null
          id?: string
          school_year?: number | null
          sport_id?: string | null
          taken_on?: string
          title: string
          visibility?: string
          volunteer_event_id?: string | null
        }
        Update: {
          calendar_event_id?: string | null
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          description?: string
          grade?: number | null
          id?: string
          school_year?: number | null
          sport_id?: string | null
          taken_on?: string
          title?: string
          visibility?: string
          volunteer_event_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gallery_albums_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      gallery_categories: {
        Row: { icon: string; id: string; name: string; position: number }
        Insert: { icon?: string; id?: string; name: string; position?: number }
        Update: { icon?: string; id?: string; name?: string; position?: number }
        Relationships: []
      }
      gallery_photos: {
        Row: {
          album_id: string
          caption: string
          created_at: string
          created_by: string | null
          height: number
          id: string
          path: string
          width: number
        }
        Insert: {
          album_id: string
          caption?: string
          created_at?: string
          created_by?: string | null
          height: number
          id?: string
          path: string
          width: number
        }
        Update: {
          album_id?: string
          caption?: string
          created_at?: string
          created_by?: string | null
          height?: number
          id?: string
          path?: string
          width?: number
        }
        Relationships: [
          {
            foreignKeyName: "gallery_photos_album_id_fkey"
            columns: ["album_id"]
            isOneToOne: false
            referencedRelation: "gallery_albums"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gallery_photos_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      location_consents: {
        Row: {
          allowed: boolean
          answered_at: string
          user_id: string
        }
        Insert: {
          allowed: boolean
          answered_at?: string
          user_id: string
        }
        Update: {
          allowed?: boolean
          answered_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "location_consents_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lunch_closed_days: {
        Row: {
          day: string
          reason: string
        }
        Insert: {
          day: string
          reason?: string
        }
        Update: {
          day?: string
          reason?: string
        }
        Relationships: []
      }
      lunch_visits: {
        Row: {
          allergy_ack_at: string
          cancel_reason: string
          cancelled_by: string | null
          created_at: string
          day: string
          guests: number
          id: string
          note: string
          status: string
          student_id: string
          visitor_id: string
          window_id: string
        }
        Insert: {
          allergy_ack_at: string
          cancel_reason?: string
          cancelled_by?: string | null
          created_at?: string
          day: string
          guests?: number
          id?: string
          note?: string
          status?: string
          student_id: string
          visitor_id: string
          window_id: string
        }
        Update: {
          allergy_ack_at?: string
          cancel_reason?: string
          cancelled_by?: string | null
          created_at?: string
          day?: string
          guests?: number
          id?: string
          note?: string
          status?: string
          student_id?: string
          visitor_id?: string
          window_id?: string
        }
        Relationships: []
      }
      lunch_windows: {
        Row: {
          active: boolean
          capacity: number
          created_at: string
          end_time: string
          grade_from: number
          grade_to: number
          id: string
          name: string
          start_time: string
          weekdays: number[]
        }
        Insert: {
          active?: boolean
          capacity: number
          created_at?: string
          end_time: string
          grade_from: number
          grade_to: number
          id?: string
          name: string
          start_time: string
          weekdays: number[]
        }
        Update: {
          active?: boolean
          capacity?: number
          created_at?: string
          end_time?: string
          grade_from?: number
          grade_to?: number
          id?: string
          name?: string
          start_time?: string
          weekdays?: number[]
        }
        Relationships: []
      }
      newsletters: {
        Row: {
          blocks: Json
          created_at: string
          created_by: string | null
          id: string
          sent_on: string
          source_url: string
          title: string
        }
        Insert: {
          blocks: Json
          created_at?: string
          created_by?: string | null
          id?: string
          sent_on: string
          source_url: string
          title: string
        }
        Update: {
          blocks?: Json
          created_at?: string
          created_by?: string | null
          id?: string
          sent_on?: string
          source_url?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "newsletters_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_verses: {
        Row: {
          day: string
          reference: string
          thought: string
          updated_at: string
          updated_by: string | null
          verse: string
        }
        Insert: {
          day: string
          reference: string
          thought?: string
          updated_at?: string
          updated_by?: string | null
          verse: string
        }
        Update: {
          day?: string
          reference?: string
          thought?: string
          updated_at?: string
          updated_by?: string | null
          verse?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_verses_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      dress_days: {
        Row: {
          created_at: string
          created_by: string | null
          details: string
          grade_from: number | null
          grade_to: number | null
          id: string
          on_date: string
          title: string
          week: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          details?: string
          grade_from?: number | null
          grade_to?: number | null
          id?: string
          on_date: string
          title: string
          week?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          details?: string
          grade_from?: number | null
          grade_to?: number | null
          id?: string
          on_date?: string
          title?: string
          week?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "dress_days_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          all_day: boolean
          category: string
          created_at: string
          created_by: string | null
          description: string | null
          end_time: string | null
          ends_on: string | null
          group_id: string | null
          id: string
          location: string | null
          start_time: string | null
          starts_on: string
          title: string
        }
        Insert: {
          all_day?: boolean
          category?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          end_time?: string | null
          ends_on?: string | null
          group_id?: string | null
          id?: string
          location?: string | null
          start_time?: string | null
          starts_on: string
          title: string
        }
        Update: {
          all_day?: boolean
          category?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          end_time?: string | null
          ends_on?: string | null
          group_id?: string | null
          id?: string
          location?: string | null
          start_time?: string | null
          starts_on?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "events_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "events_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      family_messages: {
        Row: { author_id: string | null; body: string; created_at: string; id: string; thread_id: string; files: Json }
        Insert: { author_id?: string | null; body: string; created_at?: string; id?: string; thread_id: string }
        Update: { author_id?: string | null; body?: string; created_at?: string; id?: string; thread_id?: string }
        Relationships: []
      }
      family_thread_reads: {
        Row: { read_at: string; thread_id: string; user_id: string }
        Insert: { read_at?: string; thread_id: string; user_id: string }
        Update: { read_at?: string; thread_id?: string; user_id?: string }
        Relationships: []
      }
      family_threads: {
        Row: { created_at: string; id: string; last_message_at: string | null; student_id: string; teacher_id: string }
        Insert: { created_at?: string; id?: string; last_message_at?: string | null; student_id: string; teacher_id: string }
        Update: { created_at?: string; id?: string; last_message_at?: string | null; student_id?: string; teacher_id?: string }
        Relationships: []
      }
      family_pickups: {
        Row: {
          created_at: string
          family_id: string
          student_id: string
        }
        Insert: {
          created_at?: string
          family_id: string
          student_id: string
        }
        Update: {
          created_at?: string
          family_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_pickups_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_pickups_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      family_requests: {
        Row: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          details: Json
          id: string
          kind: string
          requested_by: string
          status: string
          student_id: string | null
        }
        Insert: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          details: Json
          id?: string
          kind: string
          requested_by: string
          status?: string
          student_id?: string | null
        }
        Update: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          details?: Json
          id?: string
          kind?: string
          requested_by?: string
          status?: string
          student_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "family_requests_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_requests_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_requests_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      groups: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          category: string
          color: string
          created_at: string
          created_by: string | null
          description: string
          grade: number | null
          icon: string
          id: string
          name: string
          parent_group_id: string | null
          school_year: number | null
          settings: Json
          slug: string | null
          tags: string[]
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          category?: string
          color?: string
          created_at?: string
          created_by?: string | null
          description?: string
          grade?: number | null
          icon?: string
          id?: string
          name: string
          parent_group_id?: string | null
          school_year?: number | null
          settings: Json
          slug?: string | null
          tags?: string[]
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          category?: string
          color?: string
          created_at?: string
          created_by?: string | null
          description?: string
          grade?: number | null
          icon?: string
          id?: string
          name?: string
          parent_group_id?: string | null
          school_year?: number | null
          settings?: Json
          slug?: string | null
          tags?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "groups_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "groups_parent_group_id_fkey"
            columns: ["parent_group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      help_session_bookings: {
        Row: {
          booked_at: string
          session_id: string
          student_id: string
        }
        Insert: {
          booked_at?: string
          session_id: string
          student_id: string
        }
        Update: {
          booked_at?: string
          session_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "help_session_bookings_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "help_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "help_session_bookings_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      help_session_sections: {
        Row: {
          section_id: string
          session_id: string
        }
        Insert: {
          section_id: string
          session_id: string
        }
        Update: {
          section_id?: string
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "help_session_sections_section_id_fkey"
            columns: ["section_id"]
            isOneToOne: false
            referencedRelation: "rosters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "help_session_sections_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "help_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      help_sessions: {
        Row: {
          cancelled_at: string | null
          created_at: string
          day: string
          details: string
          end_time: string
          id: string
          place: string
          spots: number
          start_time: string
          teacher_id: string
          title: string
        }
        Insert: {
          cancelled_at?: string | null
          created_at?: string
          day: string
          details?: string
          end_time: string
          id?: string
          place?: string
          spots: number
          start_time: string
          teacher_id: string
          title: string
        }
        Update: {
          cancelled_at?: string | null
          created_at?: string
          day?: string
          details?: string
          end_time?: string
          id?: string
          place?: string
          spots?: number
          start_time?: string
          teacher_id?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "help_sessions_teacher_id_fkey"
            columns: ["teacher_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      section_meetings: {
        Row: {
          created_at: string
          end_time: string
          id: string
          room: string
          section_id: string
          start_time: string
          weekdays: number[]
        }
        Insert: {
          created_at?: string
          end_time: string
          id?: string
          room?: string
          section_id: string
          start_time: string
          weekdays: number[]
        }
        Update: {
          created_at?: string
          end_time?: string
          id?: string
          room?: string
          section_id?: string
          start_time?: string
          weekdays?: number[]
        }
        Relationships: [
          {
            foreignKeyName: "section_meetings_section_id_fkey"
            columns: ["section_id"]
            isOneToOne: false
            referencedRelation: "rosters"
            referencedColumns: ["id"]
          },
        ]
      }
      sis_alerts_sent: {
        Row: {
          course_key: string
          item_key: string
          kind: string
          sent_at: string
          student_id: string
        }
        Insert: {
          course_key: string
          item_key?: string
          kind: string
          sent_at?: string
          student_id: string
        }
        Update: {
          course_key?: string
          item_key?: string
          kind?: string
          sent_at?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sis_alerts_sent_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_marks: {
        Row: {
          chat_id: string
          kind: string
          push_muted_until: string | null
          read_at: string | null
          user_id: string
        }
        Insert: {
          chat_id: string
          kind: string
          push_muted_until?: string | null
          read_at?: string | null
          user_id: string
        }
        Update: {
          chat_id?: string
          kind?: string
          push_muted_until?: string | null
          read_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_marks_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      college_dates: {
        Row: {
          created_at: string
          created_by: string | null
          day: string
          details: string
          id: string
          kind: string
          link: string | null
          register_by: string | null
          title: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          day: string
          details?: string
          id?: string
          kind: string
          link?: string | null
          register_by?: string | null
          title: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          day?: string
          details?: string
          id?: string
          kind?: string
          link?: string | null
          register_by?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "college_dates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      college_steps: {
        Row: {
          created_at: string
          details: string
          grade: number
          id: string
          position: number
          title: string
        }
        Insert: {
          created_at?: string
          details?: string
          grade: number
          id?: string
          position?: number
          title: string
        }
        Update: {
          created_at?: string
          details?: string
          grade?: number
          id?: string
          position?: number
          title?: string
        }
        Relationships: [
        ]
      }
      college_steps_done: {
        Row: {
          done_at: string
          step_id: string
          student_id: string
        }
        Insert: {
          done_at?: string
          step_id: string
          student_id: string
        }
        Update: {
          done_at?: string
          step_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "college_steps_done_step_id_fkey"
            columns: ["step_id"]
            isOneToOne: false
            referencedRelation: "college_steps"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "college_steps_done_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      transcript_requests: {
        Row: {
          address: string
          counselor_note: string
          created_at: string
          handled_at: string | null
          handled_by: string | null
          id: string
          method: string
          needed_by: string | null
          note: string
          send_to: string
          status: string
          student_id: string
        }
        Insert: {
          address?: string
          counselor_note?: string
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          method: string
          needed_by?: string | null
          note?: string
          send_to: string
          status?: string
          student_id: string
        }
        Update: {
          address?: string
          counselor_note?: string
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          method?: string
          needed_by?: string | null
          note?: string
          send_to?: string
          status?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transcript_requests_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      folder_note_attachments: {
        Row: {
          created_at: string
          height: number | null
          id: string
          kind: string
          name: string
          note_id: string
          path: string | null
          position: number
          size_bytes: number | null
          url: string | null
          width: number | null
        }
        Insert: {
          created_at?: string
          height?: number | null
          id?: string
          kind: string
          name?: string
          note_id: string
          path?: string | null
          position?: number
          size_bytes?: number | null
          url?: string | null
          width?: number | null
        }
        Update: {
          created_at?: string
          height?: number | null
          id?: string
          kind?: string
          name?: string
          note_id?: string
          path?: string | null
          position?: number
          size_bytes?: number | null
          url?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "folder_note_attachments_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "folder_notes"
            referencedColumns: ["id"]
          },
        ]
      }
      guardians: {
        Row: {
          guardian_id: string
          relation: string | null
          student_id: string
        }
        Insert: {
          guardian_id: string
          relation?: string | null
          student_id: string
        }
        Update: {
          guardian_id?: string
          relation?: string | null
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guardians_guardian_id_fkey"
            columns: ["guardian_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guardians_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      market_listings: {
        Row: {
          buyer_id: string | null
          condition: string
          created_at: string
          description: string
          id: string
          photo_path: string | null
          price_cents: number
          quantity: number
          sale_cents: number | null
          seller_id: string
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          buyer_id?: string | null
          condition: string
          created_at?: string
          description?: string
          id?: string
          photo_path?: string | null
          price_cents: number
          quantity?: number
          sale_cents?: number | null
          seller_id: string
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          buyer_id?: string | null
          condition?: string
          created_at?: string
          description?: string
          id?: string
          photo_path?: string | null
          price_cents?: number
          quantity?: number
          sale_cents?: number | null
          seller_id?: string
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "market_listings_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_listings_seller_id_fkey"
            columns: ["seller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      market_responses: {
        Row: {
          agreed_cents: number | null
          buyer_id: string
          counter_cents: number | null
          created_at: string
          id: string
          kind: string
          listing_id: string
          message: string | null
          offer_cents: number | null
          status: string
          updated_at: string
        }
        Insert: {
          agreed_cents?: number | null
          buyer_id: string
          counter_cents?: number | null
          created_at?: string
          id?: string
          kind: string
          listing_id: string
          message?: string | null
          offer_cents?: number | null
          status: string
          updated_at?: string
        }
        Update: {
          agreed_cents?: number | null
          buyer_id?: string
          counter_cents?: number | null
          created_at?: string
          id?: string
          kind?: string
          listing_id?: string
          message?: string | null
          offer_cents?: number | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "market_responses_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "market_responses_listing_id_fkey"
            columns: ["listing_id"]
            isOneToOne: false
            referencedRelation: "market_listings"
            referencedColumns: ["id"]
          },
        ]
      }
      market_terms_acceptances: {
        Row: {
          accepted_at: string
          user_id: string
          version: number
        }
        Insert: {
          accepted_at?: string
          user_id: string
          version: number
        }
        Update: {
          accepted_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "market_terms_acceptances_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      memberships: {
        Row: {
          hidden_at: string | null
          can_post: boolean
          group_id: string
          joined_at: string
          muted_until: string | null
          notification: string | null
          push_muted_until: string | null
          role: string
          rule_id: string | null
          source: string
          user_id: string
        }
        Insert: {
          hidden_at?: string | null
          can_post?: boolean
          group_id: string
          joined_at?: string
          muted_until?: string | null
          notification?: string | null
          push_muted_until?: string | null
          role: string
          rule_id?: string | null
          source?: string
          user_id: string
        }
        Update: {
          hidden_at?: string | null
          can_post?: boolean
          group_id?: string
          joined_at?: string
          muted_until?: string | null
          notification?: string | null
          push_muted_until?: string | null
          role?: string
          rule_id?: string | null
          source?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memberships_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "assignment_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_dismissals: {
        Row: {
          dismissed_at: string
          notification_id: string
          user_id: string
        }
        Insert: {
          dismissed_at?: string
          notification_id: string
          user_id: string
        }
        Update: {
          dismissed_at?: string
          notification_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_dismissals_notification_id_fkey"
            columns: ["notification_id"]
            isOneToOne: false
            referencedRelation: "notifications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_dismissals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_opens: {
        Row: {
          notification_id: string
          opened_at: string
          user_id: string
        }
        Insert: {
          notification_id: string
          opened_at?: string
          user_id: string
        }
        Update: {
          notification_id?: string
          opened_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_opens_notification_id_fkey"
            columns: ["notification_id"]
            isOneToOne: false
            referencedRelation: "notifications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_opens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          audience: string
          body: string
          created_at: string
          created_by: string | null
          data: Json
          error: string | null
          group_id: string | null
          id: string
          post_id: string | null
          push_attempts: number
          push_claim_id: string | null
          push_claim_until: string | null
          push_delivery_error: string | null
          push_remaining: string[] | null
          push_retry_after: string
          roles: string[] | null
          sent_count: number
          status: string
          title: string
          urgent: boolean
          user_id: string | null
        }
        Insert: {
          audience: string
          body: string
          created_at?: string
          created_by?: string | null
          data?: Json
          error?: string | null
          group_id?: string | null
          id?: string
          post_id?: string | null
          push_attempts?: number
          push_claim_id?: string | null
          push_claim_until?: string | null
          push_delivery_error?: string | null
          push_remaining?: string[] | null
          push_retry_after?: string
          roles?: string[] | null
          sent_count?: number
          status?: string
          title: string
          urgent?: boolean
          user_id?: string | null
        }
        Update: {
          audience?: string
          body?: string
          created_at?: string
          created_by?: string | null
          data?: Json
          error?: string | null
          group_id?: string | null
          id?: string
          post_id?: string | null
          push_attempts?: number
          push_claim_id?: string | null
          push_claim_until?: string | null
          push_delivery_error?: string | null
          push_remaining?: string[] | null
          push_retry_after?: string
          roles?: string[] | null
          sent_count?: number
          status?: string
          title?: string
          urgent?: boolean
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notifications_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      personal_events: {
        Row: {
          created_at: string
          end_time: string | null
          id: string
          location: string | null
          notes: string
          owner_id: string
          sport_event_id: string | null
          start_time: string | null
          starts_on: string | null
          title: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          end_time?: string | null
          id?: string
          location?: string | null
          notes?: string
          owner_id: string
          sport_event_id?: string | null
          start_time?: string | null
          starts_on?: string | null
          title?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          end_time?: string | null
          id?: string
          location?: string | null
          notes?: string
          owner_id?: string
          sport_event_id?: string | null
          start_time?: string | null
          starts_on?: string | null
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "personal_events_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "personal_events_sport_event_id_fkey"
            columns: ["sport_event_id"]
            isOneToOne: false
            referencedRelation: "sport_events"
            referencedColumns: ["id"]
          },
        ]
      }
      pickup_authorizations: {
        Row: {
          created_at: string
          ends_on: string | null
          granted_by: string | null
          id: string
          person_id: string
          relationship: string
          starts_on: string
          student_id: string
        }
        Insert: {
          created_at?: string
          ends_on?: string | null
          granted_by?: string | null
          id?: string
          person_id: string
          relationship: string
          starts_on?: string
          student_id: string
        }
        Update: {
          created_at?: string
          ends_on?: string | null
          granted_by?: string | null
          id?: string
          person_id?: string
          relationship?: string
          starts_on?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pickup_authorizations_granted_by_fkey"
            columns: ["granted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pickup_authorizations_person_id_fkey"
            columns: ["person_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pickup_authorizations_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pickup_numbers: {
        Row: {
          number: string
          student_id: string
          updated_at: string
        }
        Insert: {
          number: string
          student_id: string
          updated_at?: string
        }
        Update: {
          number?: string
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pickup_numbers_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pickup_transfers: {
        Row: {
          answered_at: string | null
          created_at: string
          day: string
          from_id: string | null
          id: string
          request_id: string
          status: string
          student_id: string
          to_id: string
        }
        Insert: {
          answered_at?: string | null
          created_at?: string
          day: string
          from_id?: string | null
          id?: string
          request_id: string
          status?: string
          student_id: string
          to_id: string
        }
        Update: {
          answered_at?: string | null
          created_at?: string
          day?: string
          from_id?: string | null
          id?: string
          request_id?: string
          status?: string
          student_id?: string
          to_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pickup_transfers_from_id_fkey"
            columns: ["from_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pickup_transfers_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pickup_transfers_to_id_fkey"
            columns: ["to_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      poll_options: {
        Row: {
          id: string
          label: string
          position: number
          post_id: string
        }
        Insert: {
          id?: string
          label: string
          position?: number
          post_id: string
        }
        Update: {
          id?: string
          label?: string
          position?: number
          post_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "poll_options_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      poll_votes: {
        Row: {
          option_id: string
          post_id: string
          user_id: string
        }
        Insert: {
          option_id: string
          post_id: string
          user_id: string
        }
        Update: {
          option_id?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "poll_votes_option_id_fkey"
            columns: ["option_id"]
            isOneToOne: false
            referencedRelation: "poll_options"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "poll_votes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "poll_votes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      post_follows: {
        Row: {
          following: boolean
          post_id: string
          user_id: string
        }
        Insert: {
          following?: boolean
          post_id: string
          user_id: string
        }
        Update: {
          following?: boolean
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_follows_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_follows_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      post_views: {
        Row: {
          first_seen_at: string
          last_seen_at: string
          post_id: string
          times: number
          user_id: string
        }
        Insert: {
          first_seen_at?: string
          last_seen_at?: string
          post_id: string
          times?: number
          user_id: string
        }
        Update: {
          first_seen_at?: string
          last_seen_at?: string
          post_id?: string
          times?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_views_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_views_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      post_votes: {
        Row: {
          post_id: string
          user_id: string
          value: number
        }
        Insert: {
          post_id: string
          user_id: string
          value: number
        }
        Update: {
          post_id?: string
          user_id?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "post_votes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_votes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      posts: {
        Row: {
          attachments: Json
          author_id: string | null
          body: string
          comments_locked: boolean
          created_at: string
          edited_at: string | null
          files: Json
          group_id: string
          id: string
          kind: string
          pinned: boolean
          score: number
          status: string
          title: string | null
        }
        Insert: {
          attachments?: Json
          author_id?: string | null
          body?: string
          comments_locked?: boolean
          created_at?: string
          edited_at?: string | null
          group_id: string
          id?: string
          kind: string
          pinned?: boolean
          score?: number
          status?: string
          title?: string | null
        }
        Update: {
          attachments?: Json
          author_id?: string | null
          body?: string
          comments_locked?: boolean
          created_at?: string
          edited_at?: string | null
          group_id?: string
          id?: string
          kind?: string
          pinned?: boolean
          score?: number
          status?: string
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "posts_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posts_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_private: {
        Row: {
          email: string | null
          id: string
        }
        Insert: {
          email?: string | null
          id: string
        }
        Update: {
          email?: string | null
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_private_id_fkey"
            columns: ["id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          admin_tier: string | null
          avatar_url: string | null
          carline_duty: boolean
          extended_care_duty: boolean
          class_of: number | null
          created_at: string
          first_name: string
          grade: number | null
          id: string
          last_name: string
          managed: boolean
          permissions: string[]
          school_role: string | null
          school_nurse: boolean
          volunteer_lead: boolean
        }
        Insert: {
          admin_tier?: string | null
          avatar_url?: string | null
          carline_duty?: boolean
          extended_care_duty?: boolean
          class_of?: number | null
          created_at?: string
          first_name?: string
          grade?: number | null
          id?: string
          last_name?: string
          managed?: boolean
          permissions?: string[]
          school_role?: string | null
          school_nurse?: boolean
          volunteer_lead?: boolean
        }
        Update: {
          admin_tier?: string | null
          avatar_url?: string | null
          carline_duty?: boolean
          extended_care_duty?: boolean
          class_of?: number | null
          created_at?: string
          first_name?: string
          grade?: number | null
          id?: string
          last_name?: string
          managed?: boolean
          permissions?: string[]
          school_role?: string | null
          school_nurse?: boolean
          volunteer_lead?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "profiles_admin_tier_fkey"
            columns: ["admin_tier"]
            isOneToOne: false
            referencedRelation: "admin_roles"
            referencedColumns: ["id"]
          },
        ]
      }
      push_tokens: {
        Row: {
          platform: string | null
          session_id: string | null
          token: string
          updated_at: string
          user_id: string
        }
        Insert: {
          platform?: string | null
          session_id?: string | null
          token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          platform?: string | null
          token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reactions: {
        Row: {
          emoji: string
          post_id: string
          user_id: string
        }
        Insert: {
          emoji: string
          post_id: string
          user_id: string
        }
        Update: {
          emoji?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reactions_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      roster_members: {
        Row: {
          profile_id: string
          roster_id: string
        }
        Insert: {
          profile_id: string
          roster_id: string
        }
        Update: {
          profile_id?: string
          roster_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "roster_members_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "roster_members_roster_id_fkey"
            columns: ["roster_id"]
            isOneToOne: false
            referencedRelation: "rosters"
            referencedColumns: ["id"]
          },
        ]
      }
      rosters: {
        Row: {
          id: string
          kind: string
          lead_id: string | null
          name: string
        }
        Insert: {
          id: string
          kind: string
          lead_id?: string | null
          name: string
        }
        Update: {
          id?: string
          kind?: string
          lead_id?: string | null
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "rosters_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      school_question_messages: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          from_school: boolean
          id: string
          question_id: string
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          from_school: boolean
          id?: string
          question_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          from_school?: boolean
          id?: string
          question_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "school_question_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "school_question_messages_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "school_questions"
            referencedColumns: ["id"]
          },
        ]
      }
      school_questions: {
        Row: {
          answered_at: string | null
          asker_id: string
          assigned_at: string | null
          assigned_by: string | null
          assignee_id: string | null
          created_at: string
          id: string
          status: string
          subject: string
          topic: string
          updated_at: string
          waiting_since: string | null
        }
        Insert: {
          answered_at?: string | null
          asker_id: string
          assigned_at?: string | null
          assigned_by?: string | null
          assignee_id?: string | null
          created_at?: string
          id?: string
          status?: string
          subject: string
          topic?: string
          updated_at?: string
          waiting_since?: string | null
        }
        Update: {
          answered_at?: string | null
          asker_id?: string
          assigned_at?: string | null
          assigned_by?: string | null
          assignee_id?: string | null
          created_at?: string
          id?: string
          status?: string
          subject?: string
          topic?: string
          updated_at?: string
          waiting_since?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "school_questions_asker_id_fkey"
            columns: ["asker_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "school_questions_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "school_questions_assignee_id_fkey"
            columns: ["assignee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sport_bulletins: {
        Row: {
          author_id: string
          body: string
          created_at: string
          id: string
          pinned: boolean
          sport_id: string
          title: string
          updated_at: string
        }
        Insert: {
          author_id: string
          body: string
          created_at?: string
          id?: string
          pinned?: boolean
          sport_id: string
          title?: string
          updated_at?: string
        }
        Update: {
          author_id?: string
          body?: string
          created_at?: string
          id?: string
          pinned?: boolean
          sport_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      sport_chat_messages: {
        Row: { author_id: string; body: string; created_at: string; files: Json; id: string; sport_id: string }
        Insert: { author_id: string; body: string; created_at?: string; id?: string; sport_id: string }
        Update: { author_id?: string; body?: string; created_at?: string; id?: string; sport_id?: string }
        Relationships: []
      }
      sport_coaches: {
        Row: {
          sport_id: string
          user_id: string
        }
        Insert: {
          sport_id: string
          user_id: string
        }
        Update: {
          sport_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sport_coaches_sport_id_fkey"
            columns: ["sport_id"]
            isOneToOne: false
            referencedRelation: "sports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sport_coaches_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sport_event_rsvps: {
        Row: {
          answered_by: string | null
          event_id: string
          status: string
          student_id: string
          updated_at: string
        }
        Insert: {
          answered_by?: string | null
          event_id: string
          status: string
          student_id: string
          updated_at?: string
        }
        Update: {
          answered_by?: string | null
          event_id?: string
          status?: string
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sport_event_rsvps_answered_by_fkey"
            columns: ["answered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sport_event_rsvps_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "sport_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sport_event_rsvps_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sport_events: {
        Row: {
          address: string | null
          cancelled: boolean
          created_at: string
          created_by: string | null
          ends_at: string | null
          home: boolean | null
          id: string
          kind: string
          location: string | null
          notes: string
          season_id: string
          starts_at: string
          title: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          cancelled?: boolean
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          home?: boolean | null
          id?: string
          kind?: string
          location?: string | null
          notes?: string
          season_id: string
          starts_at: string
          title: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          cancelled?: boolean
          created_at?: string
          created_by?: string | null
          ends_at?: string | null
          home?: boolean | null
          id?: string
          kind?: string
          location?: string | null
          notes?: string
          season_id?: string
          starts_at?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sport_events_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sport_events_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "sport_seasons"
            referencedColumns: ["id"]
          },
        ]
      }
      sport_follows: {
        Row: {
          created_at: string
          sport_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          sport_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          sport_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sport_follows_sport_id_fkey"
            columns: ["sport_id"]
            isOneToOne: false
            referencedRelation: "sports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sport_follows_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sport_registrations: {
        Row: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string
          id: string
          note: string
          requested_by: string | null
          season_id: string
          status: string
          student_id: string
        }
        Insert: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string
          id?: string
          note?: string
          requested_by?: string | null
          season_id: string
          status?: string
          student_id: string
        }
        Update: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string
          id?: string
          note?: string
          requested_by?: string | null
          season_id?: string
          status?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sport_registrations_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sport_registrations_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sport_registrations_season_id_fkey"
            columns: ["season_id"]
            isOneToOne: false
            referencedRelation: "sport_seasons"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sport_registrations_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sport_seasons: {
        Row: {
          created_at: string
          details: string
          ends_on: string
          id: string
          info_url: string | null
          max_grade: number | null
          min_grade: number | null
          name: string
          signup_announced_at: string | null
          signup_closes: string | null
          signup_opens: string | null
          sport_id: string
          starts_on: string
        }
        Insert: {
          created_at?: string
          details?: string
          ends_on: string
          id?: string
          info_url?: string | null
          max_grade?: number | null
          min_grade?: number | null
          name: string
          signup_announced_at?: string | null
          signup_closes?: string | null
          signup_opens?: string | null
          sport_id: string
          starts_on: string
        }
        Update: {
          created_at?: string
          details?: string
          ends_on?: string
          id?: string
          info_url?: string | null
          max_grade?: number | null
          min_grade?: number | null
          name?: string
          signup_announced_at?: string | null
          signup_closes?: string | null
          signup_opens?: string | null
          sport_id?: string
          starts_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "sport_seasons_sport_id_fkey"
            columns: ["sport_id"]
            isOneToOne: false
            referencedRelation: "sports"
            referencedColumns: ["id"]
          },
        ]
      }
      sports: {
        Row: {
          category: string
          created_at: string
          description: string
          icon: string
          id: string
          name: string
          photo_path: string | null
        }
        Insert: {
          category?: string
          created_at?: string
          description?: string
          icon?: string
          id?: string
          name: string
          photo_path?: string | null
        }
        Update: {
          category?: string
          created_at?: string
          description?: string
          icon?: string
          id?: string
          name?: string
          photo_path?: string | null
        }
        Relationships: []
      }
      student_details: {
        Row: {
          allergies: string
          bio: string
          birthday: string | null
          medical_notes: string
          student_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          allergies?: string
          bio?: string
          birthday?: string | null
          medical_notes?: string
          student_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          allergies?: string
          bio?: string
          birthday?: string | null
          medical_notes?: string
          student_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "student_details_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_details_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      study_cards: {
        Row: { back: string; box: number; created_at: string; deck_id: string; due_on: string; front: string; id: string; owner_id: string; position: number; reviewed_at: string | null }
        Insert: { back: string; box?: number; created_at?: string; deck_id: string; due_on?: string; front: string; id?: string; owner_id: string; position?: number; reviewed_at?: string | null }
        Update: { back?: string; box?: number; created_at?: string; deck_id?: string; due_on?: string; front?: string; id?: string; owner_id?: string; position?: number; reviewed_at?: string | null }
        Relationships: []
      }
      study_decks: {
        Row: { created_at: string; id: string; note_id: string | null; owner_id: string; studied_at: string | null; subject: string; title: string; updated_at: string }
        Insert: { created_at?: string; id?: string; note_id?: string | null; owner_id: string; studied_at?: string | null; subject?: string; title: string; updated_at?: string }
        Update: { created_at?: string; id?: string; note_id?: string | null; owner_id?: string; studied_at?: string | null; subject?: string; title?: string; updated_at?: string }
        Relationships: []
      }
      study_notes: {
        Row: { body: string; created_at: string; id: string; owner_id: string; subject: string; title: string; updated_at: string }
        Insert: { body?: string; created_at?: string; id?: string; owner_id: string; subject?: string; title?: string; updated_at?: string }
        Update: { body?: string; created_at?: string; id?: string; owner_id?: string; subject?: string; title?: string; updated_at?: string }
        Relationships: []
      }
      teacher_messages: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          files: Json
          id: string
          thread_id: string
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          thread_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          thread_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "teacher_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "teacher_messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "teacher_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      teacher_threads: {
        Row: {
          created_at: string
          id: string
          last_message_at: string | null
          student_id: string
          student_read_at: string | null
          teacher_id: string
          teacher_read_at: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          last_message_at?: string | null
          student_id: string
          student_read_at?: string | null
          teacher_id: string
          teacher_read_at?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          last_message_at?: string | null
          student_id?: string
          student_read_at?: string | null
          teacher_id?: string
          teacher_read_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "teacher_threads_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "teacher_threads_teacher_id_fkey"
            columns: ["teacher_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_settings: {
        Row: {
          push_groups: boolean
          push_marketplace: boolean
          push_replies: boolean
          push_school: boolean
          push_volunteer: boolean
          quiet_end: string | null
          quiet_start: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          push_groups?: boolean
          push_marketplace?: boolean
          push_replies?: boolean
          push_school?: boolean
          push_volunteer?: boolean
          quiet_end?: string | null
          quiet_start?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          push_groups?: boolean
          push_marketplace?: boolean
          push_replies?: boolean
          push_school?: boolean
          push_volunteer?: boolean
          quiet_end?: string | null
          quiet_start?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_settings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicles: {
        Row: {
          color: string
          created_at: string
          id: string
          kind: string
          last_used_at: string | null
          make: string
          owner_id: string
        }
        Insert: {
          color: string
          created_at?: string
          id?: string
          kind: string
          last_used_at?: string | null
          make: string
          owner_id: string
        }
        Update: {
          color?: string
          created_at?: string
          id?: string
          kind?: string
          last_used_at?: string | null
          make?: string
          owner_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicles_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      volunteer_messages: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          files: Json
          id: string
          opportunity_id: string
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          opportunity_id: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          opportunity_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "volunteer_messages_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "volunteer_messages_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "volunteer_opportunities"
            referencedColumns: ["id"]
          },
        ]
      }
      volunteer_attendance: {
        Row: {
          checked_in_at: string | null
          checked_out_at: string | null
          day: string
          marked_by: string | null
          minutes: number | null
          opportunity_id: string
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          checked_in_at?: string | null
          checked_out_at?: string | null
          day: string
          marked_by?: string | null
          minutes?: number | null
          opportunity_id: string
          status: string
          updated_at?: string
          user_id: string
        }
        Update: {
          checked_in_at?: string | null
          checked_out_at?: string | null
          day?: string
          marked_by?: string | null
          minutes?: number | null
          opportunity_id?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      volunteer_events: {
        Row: {
          created_at: string
          description: string
          ends_on: string | null
          id: string
          image: string | null
          lead_id: string
          location: string | null
          starts_on: string
          status: string
          title: string
        }
        Insert: {
          created_at?: string
          description?: string
          ends_on?: string | null
          id?: string
          image?: string | null
          lead_id: string
          location?: string | null
          starts_on: string
          status?: string
          title: string
        }
        Update: {
          created_at?: string
          description?: string
          ends_on?: string | null
          id?: string
          image?: string | null
          lead_id?: string
          location?: string | null
          starts_on?: string
          status?: string
          title?: string
        }
        Relationships: []
      }
      volunteer_invites: {
        Row: {
          answered_at: string | null
          created_at: string
          invited_by: string | null
          note: string | null
          opportunity_id: string
          status: string
          user_id: string
        }
        Insert: {
          answered_at?: string | null
          created_at?: string
          invited_by?: string | null
          note?: string | null
          opportunity_id: string
          status?: string
          user_id: string
        }
        Update: {
          answered_at?: string | null
          created_at?: string
          invited_by?: string | null
          note?: string | null
          opportunity_id?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      volunteer_opportunities: {
        Row: {
          created_at: string
          delete_reason: string | null
          description: string
          end_time: string | null
          ends_on: string | null
          event_id: string | null
          id: string
          image: string | null
          invite_only: boolean
          item: string | null
          kind: string
          lead_id: string
          location: string | null
          position: number | null
          slot_of: string | null
          quantity: number | null
          spots: number | null
          start_time: string | null
          starts_on: string
          status: string
          title: string
        }
        Insert: {
          created_at?: string
          delete_reason?: string | null
          description?: string
          end_time?: string | null
          ends_on?: string | null
          event_id?: string | null
          id?: string
          image?: string | null
          invite_only?: boolean
          item?: string | null
          kind?: string
          lead_id: string
          location?: string | null
          position?: number | null
          slot_of?: string | null
          quantity?: number | null
          spots?: number | null
          start_time?: string | null
          starts_on: string
          status?: string
          title: string
        }
        Update: {
          created_at?: string
          delete_reason?: string | null
          description?: string
          end_time?: string | null
          ends_on?: string | null
          event_id?: string | null
          id?: string
          image?: string | null
          invite_only?: boolean
          item?: string | null
          kind?: string
          lead_id?: string
          location?: string | null
          position?: number | null
          slot_of?: string | null
          quantity?: number | null
          spots?: number | null
          start_time?: string | null
          starts_on?: string
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "volunteer_opportunities_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      volunteer_signups: {
        Row: {
          created_at: string
          opportunity_id: string
          quantity: number | null
          user_id: string
        }
        Insert: {
          created_at?: string
          opportunity_id: string
          quantity?: number | null
          user_id: string
        }
        Update: {
          created_at?: string
          opportunity_id?: string
          quantity?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "volunteer_signups_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "volunteer_opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "volunteer_signups_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      wifi_access_points: {
        Row: {
          bssid: string
          building: string
          floor: string
          notes: string
          place: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          bssid: string
          building?: string
          floor?: string
          notes?: string
          place: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          bssid?: string
          building?: string
          floor?: string
          notes?: string
          place?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "wifi_access_points_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      announcement_cancel: { Args: { p_id: string }; Returns: undefined }
      announcement_reach: { Args: { p_audience: Json }; Returns: number }
      announcement_send: {
        Args: { p_audience: Json; p_audience_label?: string; p_body: string; p_link?: string; p_push?: boolean; p_send_on?: string; p_send_time?: string; p_splash?: Json; p_title: string; p_urgent?: boolean }
        Returns: string
      }
      announcement_view: { Args: { p_id: string }; Returns: Json }
      announcements_list: { Args: never; Returns: Json }
      car_carline_not_coming: { Args: { p_token: string }; Returns: Json }
      car_carline_on_my_way: {
        Args: { p_minutes: number; p_token: string }
        Returns: Json
      }
      carline_inside: {
        Args: { p_grades?: number[]; p_section?: string }
        Returns: Json
      }
      my_splash: { Args: never; Returns: Json }
      pickup_code: { Args: never; Returns: Json }
      pickup_flag_set: {
        Args: { p_note: string; p_student: string }
        Returns: undefined
      }
      pickup_flags: { Args: never; Returns: Json }
      pickup_record: { Args: { p_student: string }; Returns: Json }
      release_check: {
        Args: {
          p_code?: string
          p_how: string
          p_person?: string
          p_student: string
        }
        Returns: Json
      }
      splash_mark: { Args: { p_action: string; p_id: string }; Returns: undefined }
      board_chat_delete: { Args: { p_id: string }; Returns: undefined }
      board_chat_send: {
        Args: { p_board: string; p_body: string; p_files?: Json }
        Returns: Database["public"]["Tables"]["board_chat_messages"]["Row"]
      }
      board_decorate: {
        Args: { p_album: string; p_background: string; p_board: string; p_border: string; p_byline: string; p_title: string }
        Returns: undefined
      }
      board_editor_set: { Args: { p_board: string; p_on: boolean; p_user: string }; Returns: undefined }
      board_item_front: { Args: { p_item: string }; Returns: undefined }
      board_pin: {
        Args: { p_board: string; p_body: string; p_color?: string; p_image?: string; p_kind: string }
        Returns: string
      }
      board_post_delete: { Args: { p_id: string }; Returns: undefined }
      board_post_save: {
        Args: { p_board: string; p_body: string; p_id: string; p_pinned?: boolean; p_title: string }
        Returns: string
      }
      board_unpin: { Args: { p_item: string }; Returns: string }
      board_view: { Args: { p_board: string }; Returns: Json }
      my_boards: { Args: never; Returns: Json }
      my_chat_unread: { Args: never; Returns: { chat_id: string; kind: string; unread: number }[] }
      my_conversations: {
        Args: { p_limit?: number }
        Returns: {
          about: string | null
          icon: string | null
          id: string
          kind: string
          last_at: string
          last_author: string | null
          last_body: string | null
          muted: boolean
          title: string | null
          unread: number
        }[]
      }
      absence_cancel: { Args: { p_id: string }; Returns: undefined }
      absence_list: {
        Args: { p_days?: number; p_from?: string }
        Returns: {
          at_time: string
          classes: string
          created_at: string
          doctor_note: string | null
          doctor_note_at: string | null
          ends_on: string
          grade: number
          id: string
          kind: string
          note: string
          reason: string
          reported_by: string
          seen_at: string
          seen_by: string
          starts_on: string
          status: string
          student: string
          student_id: string
        }[]
      }
      absence_report: {
        Args: { p_at?: string; p_ends_on?: string; p_kind: string; p_note?: string; p_reason?: string; p_starts_on: string; p_student: string }
        Returns: Json
      }
      absence_seen: { Args: { p_id: string }; Returns: undefined }
      add_comment: {
        Args: { p_body: string; p_parent?: string; p_post: string }
        Returns: {
          author_id: string | null
          body: string
          created_at: string
          id: string
          is_answer: boolean
          parent_comment_id: string | null
          post_id: string
          score: number
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "comments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      add_pickup_person: {
        Args: {
          p_email: string
          p_ends?: string
          p_relationship: string
          p_starts?: string
          p_student: string
        }
        Returns: Json
      }
      admin_clear_avatar: { Args: { p_user: string }; Returns: undefined }
      admin_create_student: {
        Args: {
          p_birthday?: string
          p_first: string
          p_force?: boolean
          p_grade: number
          p_guardian?: string
          p_last: string
          p_relation?: string
        }
        Returns: string
      }
      admin_decide_family_request: {
        Args: {
          p_approve: boolean
          p_existing?: string
          p_force?: boolean
          p_note?: string
          p_request: string
        }
        Returns: string
      }
      admin_delete_role: { Args: { p_id: string }; Returns: undefined }
      admin_delete_roster: { Args: { p_roster: string }; Returns: undefined }
      admin_delete_student: { Args: { p_student: string }; Returns: undefined }
      admin_family_requests: { Args: never; Returns: Json }
      admin_link_guardian: {
        Args: {
          p_guardian: string
          p_link?: boolean
          p_relation?: string
          p_student: string
        }
        Returns: undefined
      }
      admin_list_people: {
        Args: {
          p_filter?: string
          p_limit?: number
          p_offset?: number
          p_search?: string
        }
        Returns: {
          admin_tier: string
          carline_duty: boolean
          created_at: string
          email: string
          first_name: string
          grade: number
          id: string
          last_name: string
          permissions: string[]
          school_role: string
          total: number
          volunteer_lead: boolean
        }[]
      }
      admin_list_sections: {
        Args: never
        Returns: {
          id: string
          lead_id: string
          lead_name: string
          name: string
          students: number
        }[]
      }
      admin_list_students: {
        Args: { p_limit?: number; p_offset?: number; p_search?: string }
        Returns: {
          class_of: number
          first_name: string
          grade: number
          grade_label: string
          id: string
          last_name: string
          managed: boolean
          parents: Json
          photo_path: string
          total: number
        }[]
      }
      admin_roster_member: {
        Args: { p_add?: boolean; p_roster: string; p_user: string }
        Returns: undefined
      }
      admin_save_role: {
        Args: {
          p_description: string
          p_id: string
          p_name: string
          p_permissions: string[]
        }
        Returns: {
          created_at: string
          description: string
          id: string
          is_system: boolean
          name: string
          permissions: string[]
        }
        SetofOptions: {
          from: "*"
          to: "admin_roles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      admin_section_students: {
        Args: { p_roster: string }
        Returns: {
          first_name: string
          grade: number
          has_login: boolean
          id: string
          last_name: string
        }[]
      }
      admin_set_access: {
        Args: { p_permissions?: string[]; p_tier: string; p_user: string }
        Returns: undefined
      }
      admin_set_carline_duty: {
        Args: { p_on: boolean; p_user: string }
        Returns: undefined
      }
      admin_set_director: {
        Args: { p_director: boolean; p_user: string }
        Returns: undefined
      }
      admin_set_parent_relation: {
        Args: { p_guardian: string; p_relation: string; p_student: string }
        Returns: undefined
      }
      admin_set_roster: {
        Args: {
          p_kind: string
          p_lead?: string
          p_name: string
          p_roster: string
        }
        Returns: undefined
      }
      admin_set_volunteer_lead: {
        Args: { p_on: boolean; p_user: string }
        Returns: undefined
      }
      admin_similar_students: {
        Args: {
          p_birthday?: string
          p_first: string
          p_grade?: number
          p_last: string
        }
        Returns: Json
      }
      admin_update_profile: {
        Args: {
          p_first?: string
          p_grade?: number
          p_last?: string
          p_role: string
          p_user: string
        }
        Returns: undefined
      }
      admin_update_student: {
        Args: {
          p_first: string
          p_grade: number
          p_last: string
          p_student: string
        }
        Returns: undefined
      }
      alert_location_consent: { Args: { p_allowed: boolean }; Returns: undefined }
      anonymous_author: { Args: { p_post: string }; Returns: string }
      archived_groups: { Args: never; Returns: Database["public"]["Tables"]["groups"]["Row"][] }
      ask_school: {
        Args: { p_body: string; p_subject: string; p_topic: string }
        Returns: {
          answered_at: string | null
          asker_id: string
          assigned_at: string | null
          assigned_by: string | null
          assignee_id: string | null
          created_at: string
          id: string
          status: string
          subject: string
          topic: string
          updated_at: string
          waiting_since: string | null
        }
        SetofOptions: {
          from: "*"
          to: "school_questions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      assignment_add: {
        Args: {
          p_details?: string
          p_due_on?: string
          p_roster?: string
          p_title: string
        }
        Returns: {
          created_at: string
          details: string
          due_on: string | null
          id: string
          owner_id: string
          roster_id: string | null
          title: string
        }
        SetofOptions: {
          from: "*"
          to: "assignments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      assignment_check: {
        Args: { p_assignment: string; p_done: boolean }
        Returns: undefined
      }
      assignment_delete: { Args: { p_assignment: string }; Returns: undefined }
      assignment_file_add: {
        Args: { p_assignment: string; p_mime: string; p_name: string; p_path: string; p_size: number }
        Returns: {
          assignment_id: string
          created_at: string
          id: string
          mime_type: string
          name: string
          path: string
          size_bytes: number
          student_id: string
        }
      }
      assignment_file_remove: { Args: { p_id: string }; Returns: string }
      assignment_work: { Args: { p_assignment: string }; Returns: Json }
      attendance_overview: { Args: { p_day?: string }; Returns: Json }
      calendar_feed_token: { Args: { p_new?: boolean }; Returns: string }
      cancel_family_request: { Args: { p_request: string }; Returns: undefined }
      car_carline_check_in: {
        Args: {
          p_accuracy?: number
          p_lat: number
          p_lng: number
          p_token: string
        }
        Returns: Json
      }
      car_carline_status: { Args: { p_token: string }; Returns: Json }
      carline_announce: {
        Args: {
          p_accuracy?: number
          p_lat: number
          p_lng: number
          p_students: string[]
          p_vehicle?: string
        }
        Returns: {
          arrived_at: string
          day: string
          distance_m: number | null
          guardian_id: string | null
          id: string
          picked_up_at: string | null
          picked_up_by: string | null
          status: string
          student_id: string
          vehicle: Json | null
          via: string
        }[]
        SetofOptions: {
          from: "*"
          to: "carline_pickups"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      carline_arrived: {
        Args: { p_accuracy?: number; p_lat: number; p_lng: number }
        Returns: Json
      }
      carline_board: { Args: never; Returns: Json }
      carline_cancel: { Args: { p_pickup: string }; Returns: undefined }
      carline_check_in: {
        Args: { p_students?: string[] }
        Returns: {
          arrived_at: string
          day: string
          distance_m: number | null
          guardian_id: string | null
          id: string
          picked_up_at: string | null
          picked_up_by: string | null
          status: string
          student_id: string
          vehicle: Json | null
          via: string
        }[]
        SetofOptions: {
          from: "*"
          to: "carline_pickups"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      carline_coming: { Args: never; Returns: Json }
      carline_config: { Args: never; Returns: Json }
      carline_confirm: {
        Args: { p_pickup: string }
        Returns: {
          arrived_at: string
          day: string
          distance_m: number | null
          guardian_id: string | null
          id: string
          picked_up_at: string | null
          picked_up_by: string | null
          status: string
          student_id: string
          vehicle: Json | null
          via: string
        }
        SetofOptions: {
          from: "*"
          to: "carline_pickups"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      carline_on_my_way: {
        Args: {
          p_eta: string
          p_source: string
          p_students: string[]
          p_vehicle?: string
        }
        Returns: Json
      }
      carline_on_my_way_cancel: {
        Args: { p_students?: string[] }
        Returns: undefined
      }
      carline_on_way_mine: { Args: never; Returns: Json }
      carline_open_now: { Args: { p_open: boolean }; Returns: Json }
      carline_reopen: {
        Args: { p_pickup: string }
        Returns: {
          arrived_at: string
          day: string
          distance_m: number | null
          guardian_id: string | null
          id: string
          picked_up_at: string | null
          picked_up_by: string | null
          status: string
          student_id: string
          vehicle: Json | null
          via: string
        }
        SetofOptions: {
          from: "*"
          to: "carline_pickups"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      chat_mute: { Args: { p_chat: string; p_kind: string; p_minutes?: number }; Returns: string | null }
      chat_read: { Args: { p_chat: string; p_kind: string }; Returns: undefined }
      chat_status: { Args: { p_chat: string; p_kind: string }; Returns: Json }
      checkin_students: { Args: { p_query?: string }; Returns: Json }
      checkin_today: { Args: never; Returns: Json }
      checkout_event_options: { Args: never; Returns: Json }
      checkout_list: { Args: { p_id: string }; Returns: Json }
      checkout_list_delete: { Args: { p_id: string }; Returns: undefined }
      checkout_list_for_event: { Args: { p_event: string }; Returns: string }
      checkout_list_save: { Args: { p_day: string; p_students: string[]; p_title: string }; Returns: string }
      checkout_my_lists: { Args: never; Returns: Json }
      checkout_my_students: { Args: never; Returns: Json }
      checkout_people: { Args: { p_student: string }; Returns: Json }
      checkout_release: { Args: { p_list: string; p_person: string; p_student: string }; Returns: undefined }
      checkout_unrelease: { Args: { p_list: string; p_student: string }; Returns: undefined }
      class_attendance_mark: {
        Args: {
          p_day: string
          p_section: string
          p_status: string | null
          p_students: string[]
        }
        Returns: undefined
      }
      class_attendance_roll: {
        Args: { p_day?: string; p_section: string }
        Returns: Json
      }
      grade_chats: { Args: never; Returns: Database["public"]["Tables"]["groups"]["Row"][] }
      group_archive: { Args: { p_archived: boolean; p_group: string }; Returns: Database["public"]["Tables"]["groups"]["Row"] }
      group_delete: { Args: { p_group: string; p_name: string }; Returns: undefined }
      help_session_book: { Args: { p_book?: boolean; p_id: string }; Returns: undefined }
      help_session_cancel: { Args: { p_id: string }; Returns: undefined }
      help_session_save: {
        Args: {
          p_day: string
          p_details: string
          p_end: string
          p_id: string | null
          p_place: string
          p_sections: string[]
          p_spots: number
          p_start: string
          p_title: string
        }
        Returns: string
      }
      help_sessions_mine: { Args: never; Returns: Json }
      hall_pass_send: {
        Args: { p_minutes?: number; p_note?: string; p_place?: string; p_reasons?: string[]; p_student: string; p_to: string }
        Returns: string
      }
      hall_pass_nurses: { Args: never; Returns: Json }
      hall_pass_set_nurse: { Args: { p_on: boolean; p_user: string }; Returns: undefined }
      hall_pass_arrived: { Args: { p_id: string }; Returns: undefined }
      hall_pass_cancel: { Args: { p_id: string }; Returns: undefined }
      hall_passes_mine: { Args: never; Returns: Json }
      hall_pass_students: { Args: never; Returns: Json }
      hall_pass_people: { Args: never; Returns: Json }
      student_schedule_block_save: {
        Args: {
          p_activity: string
          p_end: string
          p_id: string | null
          p_place?: string
          p_staff?: string | null
          p_start: string
          p_student: string
          p_weekdays: number[]
          p_with?: string
        }
        Returns: string
      }
      student_schedule_block_delete: { Args: { p_id: string }; Returns: undefined }
      student_schedule_import: { Args: { p_rows: Json }; Returns: Json }
      student_schedule_preview: { Args: { p_rows: Json }; Returns: Json }
      student_schedule: { Args: { p_student: string }; Returns: Json }
      student_schedules_list: { Args: never; Returns: Json }
      class_schedule: {
        Args: { p_student?: string }
        Returns: { class_name: string; end_time: string; meeting_id: string; room: string; section_id: string; start_time: string; teacher: string | null; weekdays: number[] }[]
      }
      my_next_classes: {
        Args: never
        Returns: { class_name: string; day: string; end_time: string; now: boolean; room: string; start_time: string; teacher: string | null }[]
      }
      section_meeting_delete: { Args: { p_id: string }; Returns: undefined }
      section_meeting_save: {
        Args: { p_end: string; p_id: string | null; p_room?: string; p_section: string; p_start: string; p_weekdays: number[] }
        Returns: string
      }
      student_alerts: { Args: { p_student?: string }; Returns: Json }
      college_date_delete: { Args: { p_id: string }; Returns: undefined }
      college_date_save: {
        Args: { p_day: string; p_details?: string; p_id: string | null; p_kind: string; p_link?: string; p_register_by?: string | null; p_title: string }
        Returns: string
      }
      college_plan: { Args: { p_student?: string }; Returns: Json }
      college_step_check: { Args: { p_done?: boolean; p_step: string }; Returns: undefined }
      college_step_delete: { Args: { p_id: string }; Returns: undefined }
      college_step_save: {
        Args: { p_details?: string; p_grade: number; p_id: string | null; p_position?: number; p_title: string }
        Returns: string
      }
      college_students: {
        Args: never
        Returns: { done: number; grade: number; id: string; name: string; waiting: number }[]
      }
      transcript_request: {
        Args: { p_address?: string; p_method: string; p_needed_by?: string | null; p_note?: string; p_send_to: string }
        Returns: string
      }
      transcript_request_cancel: { Args: { p_id: string }; Returns: undefined }
      transcript_request_sent: { Args: { p_id: string; p_note?: string }; Returns: undefined }
      transcript_requests_all: { Args: never; Returns: Json }
      college_opportunities: { Args: { p_student?: string }; Returns: Json }
      college_opportunities_all: { Args: never; Returns: Json }
      college_opportunity_delete: { Args: { p_id: string }; Returns: undefined }
      college_opportunity_mark: { Args: { p_id: string; p_status: string | null }; Returns: undefined }
      college_opportunity_save: {
        Args: {
          p_amount?: string; p_deadline: string; p_details?: string; p_grades?: number[]; p_id: string | null; p_kind: string; p_link?: string
          p_students?: string[]; p_tell?: boolean; p_title: string
        }
        Returns: string
      }
      college_progress: { Args: never; Returns: Json }
      my_safety_reports: { Args: never; Returns: Json }
      safety_report: {
        Args: { p_kind: string; p_named?: boolean; p_people?: string; p_place?: string; p_what: string; p_when?: string }
        Returns: string
      }
      safety_report_update: { Args: { p_id: string; p_note?: string | null; p_status: string }; Returns: undefined }
      safety_reports_all: { Args: never; Returns: Json }
      group_hide: { Args: { p_group: string; p_hidden: boolean }; Returns: undefined }
      group_mute: { Args: { p_group: string; p_minutes?: number }; Returns: string | null }
      lunch_allergy_notes: { Args: { p_student: string; p_window: string }; Returns: { others: string[]; own: string }[] }
      lunch_close_day: { Args: { p_closed: boolean; p_day: string; p_reason?: string }; Returns: undefined }
      lunch_my_kids: { Args: never; Returns: { avatar_url: string; first_name: string; grade: number; id: string; last_name: string }[] }
      lunch_rules: { Args: never; Returns: string }
      lunch_set_rules: { Args: { p_rules: string }; Returns: undefined }
      lunch_slots: {
        Args: { p_days?: number; p_from?: string; p_student: string }
        Returns: { day: string; end_time: string; my_visit: string; name: string; spots_left: number; start_time: string; window_id: string }[]
      }
      lunch_visit_book: {
        Args: { p_day: string; p_guests?: number; p_note?: string; p_read_allergies?: boolean; p_student: string; p_window: string }
        Returns: Database["public"]["Tables"]["lunch_visits"]["Row"]
      }
      lunch_visit_cancel: { Args: { p_id: string; p_reason?: string }; Returns: undefined }
      lunch_visitors: {
        Args: { p_day?: string }
        Returns: { allergies: string; booked_at: string; cancel_reason: string; classes: string; end_time: string; grade: number; guests: number; id: string; note: string; relation: string; start_time: string; status: string; student: string; visitor: string; window_name: string }[]
      }
      lunch_window_delete: { Args: { p_id: string }; Returns: undefined }
      lunch_window_save: {
        Args: { p_active?: boolean; p_capacity: number; p_end: string; p_grade_from: number; p_grade_to: number; p_id: string; p_name: string; p_start: string; p_weekdays: number[] }
        Returns: Database["public"]["Tables"]["lunch_windows"]["Row"]
      }
      my_hidden_groups: { Args: never; Returns: Database["public"]["Tables"]["groups"]["Row"][] }
      my_lunch_visits: {
        Args: never
        Returns: { cancel_reason: string; day: string; end_time: string; guests: number; id: string; mine: boolean; note: string; start_time: string; status: string; student: string; visitor: string; window_name: string }[]
      }
      my_tickets: { Args: never; Returns: Json }
      newsletter_write: {
        Args: { p_blocks: Json; p_id: string; p_sent_on: string; p_title: string }
        Returns: string
      }
      school_app_name: { Args: never; Returns: string }
      school_check: { Args: { p_kind: string; p_note?: string; p_person?: string | null; p_reason?: string; p_student: string }; Returns: string }
      school_check_undo: { Args: { p_id: string }; Returns: undefined }
      carline_screen_end: { Args: { p_id: string }; Returns: Json }
      carline_screen_pair: {
        Args: { p_code: string; p_name?: string }
        Returns: Json
      }
      carline_screen_start: { Args: never; Returns: Json }
      carline_screen_view: { Args: { p_key: string }; Returns: Json }
      carline_screens: { Args: never; Returns: Json }
      carline_set_config: {
        Args: {
          p_end: string
          p_lat: number
          p_lng: number
          p_radius: number
          p_start: string
        }
        Returns: Json
      }
      carline_set_festive: {
        Args: { p_enabled: boolean; p_off: string[] }
        Returns: Json
      }
      carline_today: {
        Args: never
        Returns: {
          arrived_at: string
          day: string
          distance_m: number | null
          guardian_id: string | null
          id: string
          picked_up_at: string | null
          picked_up_by: string | null
          status: string
          student_id: string
          vehicle: Json | null
          via: string
        }[]
        SetofOptions: {
          from: "*"
          to: "carline_pickups"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      child_assignments: {
        Args: { p_from?: string; p_to?: string }
        Returns: {
          class_name: string
          details: string
          due_on: string
          id: string
          roster_id: string
          student_id: string
          title: string
        }[]
      }
      child_pickup_people: { Args: { p_student: string }; Returns: Json }
      clear_my_notifications: { Args: never; Returns: number }
      create_car_pass: { Args: never; Returns: string }
      create_group: {
        Args: {
          p_category: string
          p_color: string
          p_description: string
          p_icon: string
          p_name: string
          p_parent?: string
          p_rules?: Json
          p_settings: Json
        }
        Returns: {
          category: string
          color: string
          created_at: string
          created_by: string | null
          description: string
          icon: string
          id: string
          name: string
          parent_group_id: string | null
          settings: Json
          slug: string | null
          tags: string[]
        }
        SetofOptions: {
          from: "*"
          to: "groups"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_post: {
        Args: {
          p_anonymous?: boolean
          p_attachments?: Json
          p_body: string
          p_event?: Json
          p_files?: Json
          p_group: string
          p_kind: string
          p_list_day?: string
          p_poll_options?: string[]
          p_slots?: Json
          p_title?: string
        }
        Returns: {
          attachments: Json
          author_id: string | null
          body: string
          comments_locked: boolean
          created_at: string
          edited_at: string | null
          files: Json
          group_id: string
          id: string
          kind: string
          pinned: boolean
          score: number
          status: string
          title: string | null
        }
        SetofOptions: {
          from: "*"
          to: "posts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      critical_alert_end: {
        Args: { p_alert: string; p_note?: string }
        Returns: {
          body: string
          created_at: string
          created_by: string | null
          end_note: string | null
          ended_at: string | null
          ended_by: string | null
          id: string
          kind: string
          title: string
        }
        SetofOptions: {
          from: "*"
          to: "critical_alerts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      critical_alert_respond: {
        Args: { p_alert: string; p_note?: string; p_status: string }
        Returns: {
          alert_id: string
          note: string | null
          status: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "critical_alert_responses"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      critical_alert_send: {
        Args: { p_body?: string; p_kind: string; p_title: string }
        Returns: {
          body: string
          created_at: string
          created_by: string | null
          end_note: string | null
          ended_at: string | null
          ended_by: string | null
          id: string
          kind: string
          title: string
        }
        SetofOptions: {
          from: "*"
          to: "critical_alerts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      critical_alert_share_location: {
        Args: {
          p_accuracy?: number
          p_alert: string
          p_bssid?: string
          p_error?: string
          p_lat?: number
          p_lng?: number
          p_located_at?: string
          p_ssid?: string
        }
        Returns: undefined
      }
      alert_reach: { Args: never; Returns: Json }
      critical_alert_status: { Args: { p_alert: string }; Returns: Json }
      dismiss_notifications: { Args: { p_ids: string[] }; Returns: undefined }
      dress_day_delete: { Args: { p_id: string }; Returns: undefined }
      dress_day_save: {
        Args: {
          p_details?: string
          p_grade_from?: number
          p_grade_to?: number
          p_id: string | null
          p_on: string
          p_title: string
          p_week: string | null
        }
        Returns: string
      }
      email_claim: {
        Args: { p_limit?: number }
        Returns: {
          body: string
          claim: string
          id: string
          sender: string
          subject: string
          to_email: string
        }[]
      }
      email_done: {
        Args: { p_claim?: string; p_error?: string; p_final?: boolean; p_id: string }
        Returns: boolean
      }
      family_contacts: {
        Args: never
        Returns: { classes: string; grade: number | null; parents: string; student_id: string; student_name: string }[]
      }
      family_conversations: {
        Args: { p_student?: string | null }
        Returns: {
          id: string
          last_body: string | null
          last_from_teacher: boolean
          last_message_at: string
          parents: string | null
          student_id: string
          student_name: string
          teacher_id: string
          teacher_name: string
          unread: boolean
        }[]
      }
      family_send: { Args: { p_body: string; p_files?: Json; p_student: string; p_teacher: string }; Returns: string }
      family_thread: { Args: { p_thread: string }; Returns: Json }
      family_thread_for: { Args: { p_student: string; p_teacher: string }; Returns: string }
      family_thread_read: { Args: { p_thread: string }; Returns: undefined }
      feedback_list: {
        Args: never
        Returns: {
          area: string
          author_id: string
          author_name: string
          author_role: string
          created_at: string
          details: string
          device: string
          id: string
          kind: string
          priority: string
          reply: string
          status: string
          title: string
          updated_at: string
          workshop_id: string
          workshop_title: string
        }[]
      }
      feedback_send: {
        Args: { p_area: string; p_details?: string; p_device?: string; p_kind: string; p_title: string }
        Returns: Database["public"]["Tables"]["feedback"]["Row"]
      }
      feedback_triage: {
        Args: { p_id: string; p_priority?: string; p_reply?: string; p_status: string; p_workshop?: string }
        Returns: Database["public"]["Tables"]["feedback"]["Row"]
      }
      feedback_workshop_delete: { Args: { p_id: string }; Returns: undefined }
      feedback_workshop_save: {
        Args: { p_description?: string; p_held_on?: string; p_id: string; p_title: string }
        Returns: Database["public"]["Tables"]["feedback_workshops"]["Row"]
      }
      form_clear_payment: { Args: { p_form: string; p_student: string }; Returns: undefined }
      form_close: { Args: { p_form: string }; Returns: undefined }
      form_record_payment: {
        Args: {
          p_amount_cents: number
          p_delivered_to: string
          p_form: string
          p_method: string
          p_note?: string
          p_received_on?: string
          p_student: string
        }
        Returns: { form_id: string; student_id: string; amount_cents: number; method: string; delivered_to: string; received_on: string }
      }
      form_remind: { Args: { p_form: string }; Returns: number }
      form_send: {
        Args: {
          p_audience: string
          p_details: string
          p_due_on: string
          p_fee_cents?: number
          p_grades?: number[]
          p_link: string
          p_questions?: Json
          p_season?: string
          p_section?: string
          p_title: string
        }
        Returns: { id: string; title: string; due_on: string; status: string; questions: Json }
      }
      form_sign: {
        Args: { p_agree: boolean; p_answers: Json; p_form: string; p_signature: string; p_student: string }
        Returns: { form_id: string; student_id: string; agreed: boolean; answers: Json; signature: string; signed_at: string }
      }
      form_status: { Args: { p_form: string }; Returns: Json }
      gallery_add_photos: { Args: { p_album: string; p_photos: Json }; Returns: number }
      gallery_album_delete: { Args: { p_album: string }; Returns: string[] }
      gallery_album_leave: { Args: { p_album: string }; Returns: undefined }
      gallery_album_people: {
        Args: { p_album: string }
        Returns: { name: string; removed: boolean; removed_by_self: boolean; school_role: string; user_id: string }[]
      }
      gallery_album_save: {
        Args: { p_category?: string; p_description: string; p_id: string | null; p_notify?: boolean; p_taken_on: string; p_title: string; p_visibility?: string }
        Returns: string
      }
      gallery_album_set_member: { Args: { p_album: string; p_on: boolean; p_user: string }; Returns: undefined }
      gallery_category_delete: { Args: { p_id: string; p_move_to: string }; Returns: undefined }
      gallery_category_save: { Args: { p_icon?: string; p_id: string | null; p_name: string; p_position?: number }; Returns: string }
      gallery_event_album: { Args: { p_calendar_event?: string; p_volunteer_event?: string }; Returns: string }
      gallery_photo_delete: { Args: { p_note?: string; p_photo: string; p_reason?: string }; Returns: string }
      group_abilities: { Args: { p_group: string }; Returns: Json }
      group_post_stats: {
        Args: { p_group: string; p_limit?: number }
        Returns: {
          audience: number
          author: string
          created_at: string
          kind: string
          post_id: string
          reactions: number
          replies: number
          title: string
          viewers: number
        }[]
      }
      join_group: { Args: { p_group: string }; Returns: undefined }
      leave_group: { Args: { p_group: string }; Returns: undefined }
      mark_notifications_opened: {
        Args: { p_ids: string[] }
        Returns: undefined
      }
      market_accept_terms: { Args: { p_version: number }; Returns: undefined }
      market_answer_counter: {
        Args: { p_accept: boolean; p_response: string }
        Returns: {
          agreed_cents: number | null
          buyer_id: string
          counter_cents: number | null
          created_at: string
          id: string
          kind: string
          listing_id: string
          message: string | null
          offer_cents: number | null
          status: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "market_responses"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      market_answer_offer: {
        Args: {
          p_accept: boolean
          p_counter_cents?: number
          p_response: string
        }
        Returns: {
          agreed_cents: number | null
          buyer_id: string
          counter_cents: number | null
          created_at: string
          id: string
          kind: string
          listing_id: string
          message: string | null
          offer_cents: number | null
          status: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "market_responses"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      market_cancel_sale: { Args: { p_listing: string }; Returns: undefined }
      market_complete: { Args: { p_listing: string }; Returns: undefined }
      market_dibs: {
        Args: { p_listing: string }
        Returns: {
          agreed_cents: number | null
          buyer_id: string
          counter_cents: number | null
          created_at: string
          id: string
          kind: string
          listing_id: string
          message: string | null
          offer_cents: number | null
          status: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "market_responses"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      market_offer: {
        Args: { p_cents: number; p_listing: string; p_message?: string }
        Returns: {
          agreed_cents: number | null
          buyer_id: string
          counter_cents: number | null
          created_at: string
          id: string
          kind: string
          listing_id: string
          message: string | null
          offer_cents: number | null
          status: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "market_responses"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      market_post: {
        Args: {
          p_condition: string
          p_description: string
          p_photo_path?: string
          p_price_cents: number
          p_quantity: number
          p_title: string
        }
        Returns: {
          buyer_id: string | null
          condition: string
          created_at: string
          description: string
          id: string
          photo_path: string | null
          price_cents: number
          quantity: number
          sale_cents: number | null
          seller_id: string
          status: string
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "market_listings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      market_remove: {
        Args: { p_listing: string; p_reason?: string }
        Returns: undefined
      }
      market_select: {
        Args: { p_response: string }
        Returns: {
          buyer_id: string | null
          condition: string
          created_at: string
          description: string
          id: string
          photo_path: string | null
          price_cents: number
          quantity: number
          sale_cents: number | null
          seller_id: string
          status: string
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "market_listings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      market_terms: { Args: never; Returns: Json }
      market_withdraw: { Args: { p_response: string }; Returns: undefined }
      moderate_post: {
        Args: { p_action: string; p_post: string }
        Returns: {
          attachments: Json
          author_id: string | null
          body: string
          comments_locked: boolean
          created_at: string
          edited_at: string | null
          group_id: string
          id: string
          kind: string
          pinned: boolean
          score: number
          status: string
          title: string | null
        }
        SetofOptions: {
          from: "*"
          to: "posts"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      my_access: { Args: never; Returns: Json }
      my_children: { Args: never; Returns: Json }
      my_calendar: {
        Args: { p_from?: string; p_to?: string }
        Returns: {
          address: string
          cancelled: boolean
          end_time: string
          id: string
          location: string
          notes: string
          sport_event_id: string
          sport_id: string
          start_time: string
          starts_on: string
          title: string
        }[]
      }
      my_class_attendance: { Args: { p_day?: string }; Returns: Json }
      my_class_students: {
        Args: never
        Returns: {
          classes: string
          grade: number
          student_id: string
          student_name: string
        }[]
      }
      my_forms: { Args: never; Returns: Json }
      my_groups: { Args: never; Returns: Database["public"]["Tables"]["groups"]["Row"][] }
      my_notifications: {
        Args: { p_limit?: number }
        Returns: {
          audience: string
          body: string
          created_at: string
          created_by: string | null
          data: Json
          error: string | null
          group_id: string | null
          id: string
          post_id: string | null
          push_attempts: number
          push_claim_id: string | null
          push_claim_until: string | null
          push_delivery_error: string | null
          push_remaining: string[] | null
          push_retry_after: string
          roles: string[] | null
          sent_count: number
          status: string
          title: string
          urgent: boolean
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "notifications"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      my_pickup_children: { Args: never; Returns: string[] }
      my_pickup_transfers: { Args: never; Returns: Json }
      my_sections: {
        Args: never
        Returns: {
          id: string
          name: string
          students: number
        }[]
      }
      my_sport_schedule: {
        Args: { p_days?: number }
        Returns: {
          address: string | null
          cancelled: boolean
          created_at: string
          created_by: string | null
          ends_at: string | null
          home: boolean | null
          id: string
          kind: string
          location: string | null
          notes: string
          season_id: string
          starts_at: string
          title: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "sport_events"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      my_sports: {
        Args: never
        Returns: {
          following: boolean
          registered: boolean
          sport_id: string
        }[]
      }
      my_sub_days: { Args: never; Returns: Json }
      my_teachers: {
        Args: never
        Returns: {
          classes: string
          last_body: string
          last_message_at: string
          teacher_id: string
          teacher_name: string
          thread_id: string
          unread: boolean
        }[]
      }
      my_unread_count: { Args: never; Returns: number }
      newsletter_delete: { Args: { p_id: string }; Returns: undefined }
      newsletter_save: {
        Args: { p_blocks: Json; p_sent_on: string; p_source_url: string; p_title: string }
        Returns: string
      }
      notification_open_counts: {
        Args: { p_ids: string[] }
        Returns: {
          id: string
          opened: number
        }[]
      }
      personal_event_delete: { Args: { p_id: string }; Returns: undefined }
      personal_event_save: {
        Args: {
          p_end?: string
          p_id: string
          p_location?: string
          p_notes?: string
          p_on: string
          p_start?: string
          p_title: string
        }
        Returns: Database["public"]["Tables"]["personal_events"]["Row"]
      }
      permission_catalog: {
        Args: never
        Returns: {
          description: string
          key: string
          label: string
        }[]
      }
      pickup_transfer: {
        Args: { p_day?: string; p_students: string[]; p_to: string }
        Returns: string
      }
      pickup_transfer_answer: {
        Args: { p_accept: boolean; p_request: string }
        Returns: undefined
      }
      pickup_transfer_cancel: { Args: { p_id: string }; Returns: undefined }
      pickup_transfer_people: { Args: { p_query: string }; Returns: Json }
      post_stats: { Args: { p_post: string }; Returns: Json }
      push_claim: {
        Args: never
        Returns: {
          audience: string
          body: string
          created_at: string
          created_by: string | null
          data: Json
          error: string | null
          group_id: string | null
          id: string
          post_id: string | null
          push_attempts: number
          push_claim_id: string | null
          push_claim_until: string | null
          push_delivery_error: string | null
          push_remaining: string[] | null
          push_retry_after: string
          roles: string[] | null
          sent_count: number
          status: string
          title: string
          urgent: boolean
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "notifications"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      push_progress: {
        Args: {
          p_claim: string
          p_error?: string
          p_id: string
          p_processed: string[]
          p_results?: Json
          p_sent: number
        }
        Returns: boolean
      }
      push_receipts_claim: { Args: { p_limit?: number }; Returns: string[] }
      push_receipts_save: { Args: { p_results: Json }; Returns: number }
      push_release: {
        Args: { p_claim: string; p_error?: string; p_id: string }
        Returns: undefined
      }
      push_targets: {
        Args: { p_notification: string }
        Returns: {
          token: string
          user_id: string
        }[]
      }
      push_tokens_drop: { Args: never; Returns: undefined }
      question_assign: {
        Args: { p_assignee: string; p_question: string }
        Returns: {
          answered_at: string | null
          asker_id: string
          assigned_at: string | null
          assigned_by: string | null
          assignee_id: string | null
          created_at: string
          id: string
          status: string
          subject: string
          topic: string
          updated_at: string
          waiting_since: string | null
        }
        SetofOptions: {
          from: "*"
          to: "school_questions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      question_close: { Args: { p_question: string }; Returns: undefined }
      question_reply: {
        Args: { p_body: string; p_question: string }
        Returns: {
          author_id: string | null
          body: string
          created_at: string
          from_school: boolean
          id: string
          question_id: string
        }
        SetofOptions: {
          from: "*"
          to: "school_question_messages"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      record_post_views: { Args: { p_posts: string[] }; Returns: undefined }
      register_push_token: {
        Args: { p_platform: string; p_token: string }
        Returns: undefined
      }
      remove_pickup_person: { Args: { p_id: string }; Returns: undefined }
      request_child: {
        Args: {
          p_birthday?: string
          p_first: string
          p_grade: number
          p_last: string
          p_note?: string
          p_relation?: string
        }
        Returns: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          details: Json
          id: string
          kind: string
          requested_by: string
          status: string
          student_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "family_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      request_child_edit: {
        Args: {
          p_first: string
          p_grade: number
          p_last: string
          p_note?: string
          p_student: string
        }
        Returns: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          details: Json
          id: string
          kind: string
          requested_by: string
          status: string
          student_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "family_requests"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      revoke_car_pass: { Args: { p_token: string }; Returns: undefined }
      season_delete: { Args: { p_id: string }; Returns: undefined }
      season_save: {
        Args: {
          p_details?: string
          p_ends: string
          p_id: string
          p_info_url?: string
          p_max_grade?: number
          p_min_grade?: number
          p_name: string
          p_signup_closes?: string
          p_signup_opens?: string
          p_sport: string
          p_starts: string
        }
        Returns: {
          created_at: string
          details: string
          ends_on: string
          id: string
          info_url: string | null
          max_grade: number | null
          min_grade: number | null
          name: string
          signup_announced_at: string | null
          signup_closes: string | null
          signup_opens: string | null
          sport_id: string
          starts_on: string
        }
        SetofOptions: {
          from: "*"
          to: "sport_seasons"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sent_forms: { Args: never; Returns: Json }
      session_claim: { Args: { p_key: string; p_platform?: string }; Returns: Json }
      session_link: { Args: { p_code: string; p_key: string; p_platform?: string }; Returns: Json }
      session_link_code: { Args: never; Returns: Json }
      session_status: { Args: never; Returns: Json }
      session_unlink: { Args: never; Returns: undefined }
      send_notification: {
        Args: {
          p_audience: string
          p_body: string
          p_group?: string
          p_roles?: string[]
          p_title: string
          p_urgent?: boolean
        }
        Returns: {
          audience: string
          body: string
          created_at: string
          created_by: string | null
          data: Json
          error: string | null
          group_id: string | null
          id: string
          post_id: string | null
          push_attempts: number
          push_claim_id: string | null
          push_claim_until: string | null
          push_delivery_error: string | null
          push_remaining: string[] | null
          push_retry_after: string
          roles: string[] | null
          sent_count: number
          status: string
          title: string
          urgent: boolean
          user_id: string | null
        }
        SetofOptions: {
          from: "*"
          to: "notifications"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_child_photo: {
        Args: { p_path: string; p_student: string }
        Returns: undefined
      }
      set_membership: {
        Args: {
          p_can_post?: boolean
          p_group: string
          p_muted_until?: string
          p_remove?: boolean
          p_role?: string
          p_user: string
        }
        Returns: undefined
      }
      set_my_avatar: { Args: { p_path: string }; Returns: undefined }
      set_notification_pref: {
        Args: { p_group: string; p_pref: string }
        Returns: undefined
      }
      set_pickup_number: {
        Args: { p_number: string; p_student: string }
        Returns: undefined
      }
      set_post_follow: {
        Args: { p_follow: boolean; p_post: string }
        Returns: undefined
      }
      set_sport_photo: {
        Args: { p_path: string; p_sport: string }
        Returns: undefined
      }
      sport_album: { Args: { p_sport: string }; Returns: string }
      sport_bulletin_delete: { Args: { p_id: string }; Returns: undefined }
      sport_bulletin_save: {
        Args: { p_body: string; p_id: string | null; p_pinned?: boolean; p_sport: string | null; p_title: string }
        Returns: string
      }
      sport_chat_delete: { Args: { p_id: string }; Returns: undefined }
      sport_chat_send: {
        Args: { p_body: string; p_files?: Json; p_sport: string }
        Returns: { author_id: string; body: string; created_at: string; files: Json; id: string; sport_id: string }
      }
      sport_decide: {
        Args: { p_approve: boolean; p_note?: string; p_registration: string }
        Returns: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string
          id: string
          note: string
          requested_by: string | null
          season_id: string
          status: string
          student_id: string
        }
        SetofOptions: {
          from: "*"
          to: "sport_registrations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sport_delete: { Args: { p_id: string }; Returns: undefined }
      sport_event_attendance: {
        Args: { p_events: string[] }
        Returns: {
          event_id: string
          name: string
          status: string
          student_id: string
        }[]
      }
      sport_event_cancel: {
        Args: { p_cancelled?: boolean; p_id: string }
        Returns: {
          address: string | null
          cancelled: boolean
          created_at: string
          created_by: string | null
          ends_at: string | null
          home: boolean | null
          id: string
          kind: string
          location: string | null
          notes: string
          season_id: string
          starts_at: string
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "sport_events"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sport_event_delete: { Args: { p_id: string }; Returns: undefined }
      sport_event_save: {
        Args: {
          p_address?: string
          p_ends?: string
          p_home?: boolean
          p_id: string
          p_kind: string
          p_location?: string
          p_notes?: string
          p_season: string
          p_starts: string
          p_title: string
        }
        Returns: {
          address: string | null
          cancelled: boolean
          created_at: string
          created_by: string | null
          ends_at: string | null
          home: boolean | null
          id: string
          kind: string
          location: string | null
          notes: string
          season_id: string
          starts_at: string
          title: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "sport_events"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sport_follow: {
        Args: { p_follow: boolean; p_sport: string }
        Returns: undefined
      }
      sport_register: {
        Args: { p_note?: string; p_season: string; p_student: string }
        Returns: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string
          id: string
          note: string
          requested_by: string | null
          season_id: string
          status: string
          student_id: string
        }
        SetofOptions: {
          from: "*"
          to: "sport_registrations"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sport_roster: { Args: { p_sport: string }; Returns: Json }
      sport_rsvp: {
        Args: { p_event: string; p_status: string; p_student: string }
        Returns: undefined
      }
      sport_save: {
        Args: {
          p_category?: string
          p_description: string
          p_icon: string
          p_id: string
          p_name: string
        }
        Returns: {
          category: string
          created_at: string
          description: string
          icon: string
          id: string
          name: string
          photo_path: string | null
        }
        SetofOptions: {
          from: "*"
          to: "sports"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sport_set_coach: {
        Args: { p_on: boolean; p_sport: string; p_user: string }
        Returns: undefined
      }
      sport_withdraw: { Args: { p_registration: string }; Returns: undefined }
      student_event_plan: {
        Args: { p_event: string; p_going: boolean; p_tell?: boolean }
        Returns: number
      }
      student_events: {
        Args: { p_from?: string; p_to?: string }
        Returns: {
          address: string
          cancelled: boolean
          ends_at: string
          home: boolean
          id: string
          kind: string
          location: string
          notes: string
          planned: boolean
          season_id: string
          sport_icon: string
          sport_id: string
          sport_name: string
          starts_at: string
          students: Json
          title: string
        }[]
      }
      student_login_remove: { Args: { p_student: string }; Returns: undefined }
      student_login_request: { Args: { p_email: string; p_student: string }; Returns: Json }
      student_course: { Args: { p_course: string }; Returns: Json }
      staff_today: { Args: { p_day?: string }; Returns: Json }
      allowed_emails_list: { Args: never; Returns: Json }
      allowed_email_save: { Args: { p_email: string; p_first?: string; p_last?: string; p_role?: string | null; p_tier?: string | null; p_note?: string }; Returns: undefined }
      allowed_email_remove: { Args: { p_email: string }; Returns: undefined }
      allowed_emails_import: { Args: { p_rows: Json }; Returns: number }
      whitelist_set: { Args: { p_on: boolean }; Returns: undefined }
      role_request: { Args: { p_role: string; p_note?: string }; Returns: string }
      my_role_request: { Args: never; Returns: Json }
      role_requests_waiting: { Args: never; Returns: Json }
      role_request_decide: { Args: { p_id: string; p_role: string | null; p_reason?: string | null }; Returns: undefined }
      support_status: { Args: never; Returns: Json }
      content_report: { Args: { p_kind: string; p_id: string; p_reason: string; p_note?: string | null }; Returns: string }
      content_reports_list: { Args: { p_all?: boolean }; Returns: Json }
      content_report_resolve: { Args: { p_id: string; p_remove: boolean; p_note?: string | null }; Returns: undefined }
      block_person: { Args: { p_person: string; p_on: boolean }; Returns: undefined }
      my_blocks: { Args: never; Returns: string[] }
      mfa_reset_request: { Args: { p_note?: string }; Returns: string }
      mfa_reset_mine: { Args: never; Returns: Json }
      mfa_reset_cancel: { Args: never; Returns: undefined }
      admin_person: { Args: { p_id: string }; Returns: Json }
      mfa_resets_list: { Args: { p_all?: boolean }; Returns: Json }
      mfa_reset_do: { Args: { p_person: string; p_method: string; p_note?: string }; Returns: undefined }
      mfa_reset_decline: { Args: { p_id: string; p_note?: string }; Returns: undefined }
      support_mode: { Args: { p_on: boolean }; Returns: string | null }
      daily_verse_delete: { Args: { p_day: string }; Returns: undefined }
      daily_verse_import: { Args: { p_rows: Json }; Returns: Json }
      daily_verse_save: {
        Args: { p_day: string; p_reference: string; p_thought?: string; p_verse: string }
        Returns: {
          day: string
          reference: string
          thought: string
          updated_at: string
          updated_by: string | null
          verse: string
        }
      }
      daily_verse_today: {
        Args: never
        Returns: { day: string; reference: string; thought: string; verse: string }[]
      }
      delete_my_account: { Args: { p_confirm: string }; Returns: string }
      form_remove: { Args: { p_form: string; p_removed?: boolean }; Returns: undefined }
      folder_bulletin_send: { Args: { p_attachments?: Json; p_body: string; p_sections: string[]; p_title: string }; Returns: string }
      folder_note_send: { Args: { p_attachments?: Json; p_body: string; p_student: string; p_title: string }; Returns: string }
      folder_note_delete: { Args: { p_id: string }; Returns: undefined }
      folder_note_read: { Args: { p_id: string }; Returns: undefined }
      folder_note_remove: { Args: { p_id: string; p_removed?: boolean }; Returns: undefined }
      my_folder_notes: { Args: never; Returns: Json }
      sent_folder_notes: { Args: never; Returns: Json }
      absence_attach_note: { Args: { p_id: string; p_path: string | null }; Returns: string | null }
      parent_note_teachers: { Args: never; Returns: Json }
      parent_note_send: { Args: { p_body: string; p_student: string; p_teacher: string }; Returns: string }
      parent_note_read: { Args: { p_id: string }; Returns: undefined }
      parent_notes_list: { Args: never; Returns: Json }
      experiment_log: { Args: { p_event: string; p_key: string; p_subject?: string }; Returns: undefined }
      experiment_results: { Args: { p_key: string }; Returns: Json }
      experiment_set: { Args: { p_active: boolean; p_key: string; p_reset?: boolean }; Returns: undefined }
      experiments_list: { Args: never; Returns: Json }
      my_experiments: { Args: never; Returns: Json }
      usage_log: { Args: { p_app: string }; Returns: undefined }
      event_rsvp: { Args: { p_answer: string | null; p_post: string }; Returns: undefined }
      signup_claim: { Args: { p_slot: string }; Returns: undefined }
      signup_unclaim: { Args: { p_slot: string; p_user?: string }; Returns: undefined }
      post_extras: { Args: { p_posts: string[] }; Returns: Json }
      my_chat_plans: { Args: { p_from: string; p_to: string }; Returns: Json }
      usage_summary: { Args: { p_days?: number }; Returns: Json }
      campus_check: { Args: { p_accuracy?: number; p_kind: string; p_lat?: number; p_lng?: number }; Returns: Json }
      campus_check_for: { Args: { p_kind: string; p_person: string }; Returns: undefined }
      dismissal_mark: { Args: { p_how: string | null; p_note?: string; p_section: string; p_students: string[] }; Returns: undefined }
      extended_care_list: { Args: never; Returns: string }
      extended_care_roster: { Args: never; Returns: Json }
      extended_care_search: { Args: { p_query: string }; Returns: Json }
      extended_care_set: { Args: { p_note?: string; p_student: string; p_weekdays: number[] }; Returns: undefined }
      extended_care_set_staff: { Args: { p_on: boolean; p_user: string }; Returns: undefined }
      extended_care_staff_list: { Args: never; Returns: Json }
      my_campus_status: { Args: never; Returns: Json }
      on_site_list: { Args: never; Returns: Json }
      on_site_set_dismissal: { Args: { p_time: string }; Returns: undefined }
      on_site_today: { Args: never; Returns: Json }
      visitor_remove: { Args: { p_id: string }; Returns: undefined }
      visitor_sign_in: { Args: { p_guests?: number; p_lunch_visit?: string; p_name?: string; p_purpose?: string }; Returns: string }
      visitor_sign_out: { Args: { p_id: string }; Returns: undefined }
      visitors_today: { Args: never; Returns: Json }
      student_record: { Args: { p_student?: string }; Returns: Json }
      sis_import: { Args: { p: Json }; Returns: Json }
      student_login_status: { Args: { p_student: string }; Returns: Json }
      study_card_delete: { Args: { p_id: string }; Returns: undefined }
      study_card_edit: { Args: { p_back: string; p_front: string; p_id: string }; Returns: undefined }
      study_card_review: {
        Args: { p_id: string; p_knew: boolean }
        Returns: Database["public"]["Tables"]["study_cards"]["Row"]
      }
      study_cards_add: { Args: { p_cards: Json; p_deck: string }; Returns: number }
      study_deck_delete: { Args: { p_id: string }; Returns: undefined }
      study_deck_reset: { Args: { p_id: string }; Returns: undefined }
      study_deck_save: {
        Args: { p_id: string; p_note?: string; p_subject?: string; p_title: string }
        Returns: string
      }
      study_decks_list: {
        Args: never
        Returns: {
          cards: number
          due: number
          fresh: number
          id: string
          known: number
          next_due: string | null
          note_id: string | null
          studied_at: string | null
          subject: string
          title: string
          updated_at: string
        }[]
      }
      study_note_delete: { Args: { p_id: string }; Returns: undefined }
      study_note_save: {
        Args: { p_body: string; p_id: string; p_subject?: string; p_title: string }
        Returns: string
      }
      study_notes_list: {
        Args: { p_query?: string }
        Returns: { id: string; preview: string; subject: string; title: string; updated_at: string }[]
      }
      study_subjects: { Args: never; Returns: string[] }
      sub_options: { Args: never; Returns: Json }
      sub_schedule_delete: { Args: { p_id: string }; Returns: undefined }
      sub_schedule_list: { Args: never; Returns: Json }
      sub_schedule_save: {
        Args: {
          p_end_time: string
          p_ends_on: string
          p_id: string | null
          p_plans?: string
          p_sections: string[]
          p_start_time: string
          p_starts_on: string
          p_substitute: string
        }
        Returns: string
      }
      teacher_conversations: {
        Args: { p_student?: string }
        Returns: {
          id: string
          last_body: string
          last_message_at: string
          student_id: string
          student_name: string
          teacher_id: string
          teacher_name: string
          unread: boolean
        }[]
      }
      teacher_send: {
        Args: { p_body: string; p_files?: Json; p_student: string; p_teacher: string }
        Returns: {
          author_id: string | null
          body: string
          created_at: string
          files: Json
          id: string
          thread_id: string
        }
        SetofOptions: {
          from: "*"
          to: "teacher_messages"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      teacher_thread: { Args: { p_thread: string }; Returns: Json }
      teacher_thread_for: {
        Args: { p_student: string; p_teacher: string }
        Returns: string
      }
      teacher_thread_read: { Args: { p_thread: string }; Returns: undefined }
      ticket_admit: { Args: { p_code: string; p_event: string }; Returns: Json }
      ticket_event: { Args: { p_event: string }; Returns: Json }
      ticket_event_save: {
        Args: {
          p_closes_at: string | null
          p_event: string
          p_max_per_order?: number
          p_on_sale: boolean
          p_types: Json
        }
        Returns: undefined
      }
      ticket_for_wallet: { Args: { p_ticket: string }; Returns: Json }
      ticket_order_cancel: { Args: { p_order: string }; Returns: undefined }
      ticket_order_status: { Args: { p_order: string }; Returns: Json }
      ticket_orders_let_go: { Args: { p_event: string }; Returns: string[] }
      ticket_refund_event: { Args: { p_event: string }; Returns: string[] }
      ticket_refund_failed: {
        Args: { p_refund: string; p_why: string }
        Returns: undefined
      }
      ticket_refund_refused: {
        Args: { p_refund: string; p_why: string }
        Returns: undefined
      }
      ticket_refund_sent: {
        Args: { p_refund: string; p_stripe: string }
        Returns: undefined
      }
      ticket_refund_start: {
        Args: { p_order: string; p_tickets?: string[] }
        Returns: string
      }
      ticket_refunded_outside: { Args: { p_payment: string }; Returns: undefined }
      ticket_refunds_due: {
        Args: { p_refunds?: string[] }
        Returns: {
          again: boolean
          amount_cents: number
          payment: string
          refund_id: string
        }[]
      }
      ticket_sales: { Args: { p_event: string }; Returns: Json }
      tickets_on_sale: { Args: never; Returns: Json }
      toggle_reaction: {
        Args: { p_emoji: string; p_post: string }
        Returns: undefined
      }
      transfer_director: { Args: { p_user: string }; Returns: undefined }
      unregister_push_token: { Args: { p_token: string }; Returns: undefined }
      unused_files_claim: { Args: { p_limit?: number }; Returns: { bucket: string; path: string }[] }
      unused_files_failed: { Args: { p_bucket: string; p_error: string; p_paths: string[] }; Returns: undefined }
      update_child_details: {
        Args: {
          p_allergies: string
          p_bio: string
          p_birthday: string
          p_medical_notes: string
          p_student: string
        }
        Returns: {
          allergies: string
          bio: string
          birthday: string | null
          medical_notes: string
          student_id: string
          updated_at: string
          updated_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "student_details"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_group_settings: {
        Args: { p_group: string; p_patch: Json }
        Returns: {
          category: string
          color: string
          created_at: string
          created_by: string | null
          description: string
          icon: string
          id: string
          name: string
          parent_group_id: string | null
          settings: Json
          slug: string | null
          tags: string[]
        }
        SetofOptions: {
          from: "*"
          to: "groups"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_my_profile: {
        Args: { p_avatar?: string; p_first: string; p_last: string }
        Returns: undefined
      }
      update_my_settings: {
        Args: {
          p_push_groups: boolean
          p_push_marketplace: boolean
          p_push_replies?: boolean
          p_push_school?: boolean
          p_push_volunteer: boolean
          p_quiet_end?: string
          p_quiet_start?: string
        }
        Returns: {
          push_groups: boolean
          push_marketplace: boolean
          push_replies: boolean
          push_school: boolean
          push_volunteer: boolean
          quiet_end: string | null
          quiet_start: string | null
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "user_settings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      vehicle_delete: { Args: { p_id: string }; Returns: undefined }
      vehicle_save: {
        Args: { p_color: string; p_id: string; p_kind: string; p_make: string }
        Returns: {
          color: string
          created_at: string
          id: string
          kind: string
          last_used_at: string | null
          make: string
          owner_id: string
        }
        SetofOptions: {
          from: "*"
          to: "vehicles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      vehicle_use: { Args: { p_id: string }; Returns: undefined }
      volunteer_delete: {
        Args: { p_opportunity: string; p_reason: string }
        Returns: undefined
      }
      volunteer_pledge: {
        Args: { p_opportunity: string; p_quantity: number }
        Returns: undefined
      }
      volunteer_event_delete: { Args: { p_id: string }; Returns: undefined }
      volunteer_event_reorder: { Args: { p_event: string; p_order: string[] }; Returns: undefined }
      volunteer_event_save: {
        Args: { p_description: string; p_ends_on?: string | null; p_id: string | null; p_location?: string | null; p_starts_on: string; p_title: string }
        Returns: string
      }
      volunteer_set_event: { Args: { p_event: string | null; p_opportunity: string }; Returns: undefined }
      volunteer_add_slot: {
        Args: { p_end_time?: string; p_ends_on?: string; p_opportunity: string; p_spots?: number; p_start_time?: string; p_starts_on: string }
        Returns: Database['public']['Tables']['volunteer_opportunities']['Row']
      }
      volunteer_set_image: { Args: { p_image: string | null; p_opportunity: string }; Returns: string | null }
      volunteer_event_set_image: { Args: { p_event: string; p_image: string | null }; Returns: string | null }
      volunteer_post: {
        Args: {
          p_description: string
          p_end_time?: string
          p_ends_on?: string
          p_event?: string | null
          p_invite_only?: boolean
          p_item?: string
          p_kind?: string
          p_location?: string
          p_quantity?: number
          p_spots?: number
          p_start_time?: string
          p_starts_on: string
          p_title: string
        }
        Returns: {
          created_at: string
          delete_reason: string | null
          description: string
          end_time: string | null
          ends_on: string | null
          event_id: string | null
          id: string
          image: string | null
          invite_only: boolean
          item: string | null
          kind: string
          lead_id: string
          location: string | null
          position: number | null
          slot_of: string | null
          quantity: number | null
          spots: number | null
          start_time: string | null
          starts_on: string
          status: string
          title: string
        }
        SetofOptions: {
          from: "*"
          to: "volunteer_opportunities"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      volunteer_busy_limits: { Args: never; Returns: Json }
      volunteer_check_in_code: { Args: { p_event?: string; p_new?: boolean; p_opportunity?: string }; Returns: string }
      volunteer_history: {
        Args: { p_from?: string; p_to?: string; p_user: string }
        Returns: {
          day: string
          end_time: string | null
          event_title: string | null
          minutes: number | null
          opportunity_id: string
          start_time: string | null
          status: string
          title: string
        }[]
      }
      volunteer_invite: { Args: { p_note?: string | null; p_opportunity: string; p_users: string[] }; Returns: number }
      volunteer_invite_answer: { Args: { p_opportunity: string; p_yes: boolean }; Returns: undefined }
      volunteer_invite_cancel: { Args: { p_opportunity: string; p_user: string }; Returns: undefined }
      volunteer_invite_people: {
        Args: { p_opportunity: string; p_search?: string }
        Returns: { id: string; invite: string | null; name: string; school_role: string; signed_up: boolean }[]
      }
      volunteer_mark: {
        Args: { p_day: string; p_minutes?: number; p_opportunity: string; p_status: string | null; p_user: string }
        Returns: undefined
      }
      volunteer_say_yes: { Args: { p_opportunity: string }; Returns: undefined }
      volunteer_send: {
        Args: { p_body: string; p_files?: Json; p_opportunity: string }
        Returns: {
          author_id: string | null
          body: string
          created_at: string
          files: Json
          id: string
          opportunity_id: string
        }
        SetofOptions: {
          from: "*"
          to: "volunteer_messages"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      volunteer_scan: { Args: { p_code: string; p_done?: boolean }; Returns: Json }
      volunteer_set_busy_limits: { Args: { p_hours: number; p_shifts: number }; Returns: undefined }
      volunteer_stats: {
        Args: { p_from?: string; p_to?: string }
        Returns: {
          busy: boolean
          is_lead: boolean
          last_day: string | null
          led: number
          minutes: number
          name: string
          no_shows: number
          recent_minutes: number
          recent_shifts: number
          school_role: string
          shifts: number
          unmarked: number
          upcoming: number
          user_id: string
        }[]
      }
      volunteer_withdraw: {
        Args: { p_opportunity: string }
        Returns: undefined
      }
      vote_poll: { Args: { p_option: string }; Returns: undefined }
      vote_post: { Args: { p_post: string; p_value: number }; Returns: number }
      wifi_ap_delete: { Args: { p_bssid: string }; Returns: undefined }
      wifi_ap_import: { Args: { p_rows: Json }; Returns: number }
      wifi_ap_save: {
        Args: {
          p_bssid: string
          p_building?: string
          p_floor?: string
          p_notes?: string
          p_old?: string
          p_place: string
        }
        Returns: Database["public"]["Tables"]["wifi_access_points"]["Row"]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
