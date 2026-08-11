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
      audit_log: {
        Row: {
          actor_id: string | null
          changed_at: string
          device_id: string | null
          field_name: string
          id: number
          new_value: string | null
          old_value: string | null
          operation: string
          plant_id: string | null
          record_id: string
          table_name: string
        }
        Insert: {
          actor_id?: string | null
          changed_at?: string
          device_id?: string | null
          field_name: string
          id?: never
          new_value?: string | null
          old_value?: string | null
          operation: string
          plant_id?: string | null
          record_id: string
          table_name: string
        }
        Update: {
          actor_id?: string | null
          changed_at?: string
          device_id?: string | null
          field_name?: string
          id?: never
          new_value?: string | null
          old_value?: string | null
          operation?: string
          plant_id?: string | null
          record_id?: string
          table_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_log_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      coil_receipt: {
        Row: {
          actual_kg: number
          created_at: string
          created_by: string | null
          declared_kg: number
          grade_id: string
          heat_no: string
          id: string
          photo_path: string | null
          plant_id: string
          received_at: string
          received_by: string | null
          rust_condition: Database["public"]["Enums"]["rust_condition"]
          supplier_id: string
          thickness_mm: number
          updated_at: string
          variance_pct: number | null
          vehicle_no: string | null
          width_mm: number
        }
        Insert: {
          actual_kg: number
          created_at?: string
          created_by?: string | null
          declared_kg: number
          grade_id: string
          heat_no: string
          id?: string
          photo_path?: string | null
          plant_id: string
          received_at?: string
          received_by?: string | null
          rust_condition: Database["public"]["Enums"]["rust_condition"]
          supplier_id: string
          thickness_mm: number
          updated_at?: string
          variance_pct?: number | null
          vehicle_no?: string | null
          width_mm: number
        }
        Update: {
          actual_kg?: number
          created_at?: string
          created_by?: string | null
          declared_kg?: number
          grade_id?: string
          heat_no?: string
          id?: string
          photo_path?: string | null
          plant_id?: string
          received_at?: string
          received_by?: string | null
          rust_condition?: Database["public"]["Enums"]["rust_condition"]
          supplier_id?: string
          thickness_mm?: number
          updated_at?: string
          variance_pct?: number | null
          vehicle_no?: string | null
          width_mm?: number
        }
        Relationships: [
          {
            foreignKeyName: "coil_receipt_grade_id_fkey"
            columns: ["grade_id"]
            isOneToOne: false
            referencedRelation: "steel_grade"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coil_receipt_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coil_receipt_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "coil_receipt_received_by_fkey"
            columns: ["received_by"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "coil_receipt_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier"
            referencedColumns: ["id"]
          },
        ]
      }
      job_card: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          client_uuid: string
          created_at: string
          created_by: string | null
          ended_at: string | null
          id: string
          loss_kg: number | null
          machine_id: string
          photo_path: string | null
          plant_id: string
          process_type: Database["public"]["Enums"]["process_type"]
          rejection_note: string | null
          shift_date: string
          shift_id: string
          started_at: string
          status: Database["public"]["Enums"]["job_card_status"]
          updated_at: string
          work_order_id: string | null
          worker_id: string
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          client_uuid?: string
          created_at?: string
          created_by?: string | null
          ended_at?: string | null
          id?: string
          loss_kg?: number | null
          machine_id: string
          photo_path?: string | null
          plant_id: string
          process_type: Database["public"]["Enums"]["process_type"]
          rejection_note?: string | null
          shift_date: string
          shift_id: string
          started_at?: string
          status?: Database["public"]["Enums"]["job_card_status"]
          updated_at?: string
          work_order_id?: string | null
          worker_id: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          client_uuid?: string
          created_at?: string
          created_by?: string | null
          ended_at?: string | null
          id?: string
          loss_kg?: number | null
          machine_id?: string
          photo_path?: string | null
          plant_id?: string
          process_type?: Database["public"]["Enums"]["process_type"]
          rejection_note?: string | null
          shift_date?: string
          shift_id?: string
          started_at?: string
          status?: Database["public"]["Enums"]["job_card_status"]
          updated_at?: string
          work_order_id?: string | null
          worker_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_card_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "machine"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "v_lot_current"
            referencedColumns: ["machine_id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "job_card_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shift"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
        ]
      }
      job_input: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          job_card_id: string
          lot_id: string
          plant_id: string
          updated_at: string
          weight_kg: number
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          job_card_id: string
          lot_id: string
          plant_id: string
          updated_at?: string
          weight_kg: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          job_card_id?: string
          lot_id?: string
          plant_id?: string
          updated_at?: string
          weight_kg?: number
        }
        Relationships: [
          {
            foreignKeyName: "job_input_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "job_card"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_input_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_approval_queue"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "job_input_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_job_card_review"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "job_input_lot_id_fkey"
            columns: ["lot_id"]
            isOneToOne: false
            referencedRelation: "lot"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_input_lot_id_fkey"
            columns: ["lot_id"]
            isOneToOne: false
            referencedRelation: "v_lot_current"
            referencedColumns: ["lot_id"]
          },
          {
            foreignKeyName: "job_input_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_input_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      job_output: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          job_card_id: string
          lot_id: string
          plant_id: string
          updated_at: string
          weight_kg: number
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          job_card_id: string
          lot_id: string
          plant_id: string
          updated_at?: string
          weight_kg: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          job_card_id?: string
          lot_id?: string
          plant_id?: string
          updated_at?: string
          weight_kg?: number
        }
        Relationships: [
          {
            foreignKeyName: "job_output_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "job_card"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_output_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_approval_queue"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "job_output_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_job_card_review"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "job_output_lot_id_fkey"
            columns: ["lot_id"]
            isOneToOne: false
            referencedRelation: "lot"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_output_lot_id_fkey"
            columns: ["lot_id"]
            isOneToOne: false
            referencedRelation: "v_lot_current"
            referencedColumns: ["lot_id"]
          },
          {
            foreignKeyName: "job_output_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_output_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      lot: {
        Row: {
          coil_receipt_id: string | null
          cost_per_kg: number | null
          created_at: string
          created_by: string | null
          current_machine_id: string | null
          id: string
          length_m: number | null
          location: string | null
          lot_code: string
          lot_type: Database["public"]["Enums"]["lot_type"]
          parent_lot_id: string | null
          piece_count: number | null
          plant_id: string
          qr_payload: string | null
          sku_id: string | null
          status: Database["public"]["Enums"]["lot_status"]
          thickness_mm: number | null
          updated_at: string
          weight_kg: number
          width_mm: number | null
        }
        Insert: {
          coil_receipt_id?: string | null
          cost_per_kg?: number | null
          created_at?: string
          created_by?: string | null
          current_machine_id?: string | null
          id?: string
          length_m?: number | null
          location?: string | null
          lot_code: string
          lot_type: Database["public"]["Enums"]["lot_type"]
          parent_lot_id?: string | null
          piece_count?: number | null
          plant_id: string
          qr_payload?: string | null
          sku_id?: string | null
          status?: Database["public"]["Enums"]["lot_status"]
          thickness_mm?: number | null
          updated_at?: string
          weight_kg: number
          width_mm?: number | null
        }
        Update: {
          coil_receipt_id?: string | null
          cost_per_kg?: number | null
          created_at?: string
          created_by?: string | null
          current_machine_id?: string | null
          id?: string
          length_m?: number | null
          location?: string | null
          lot_code?: string
          lot_type?: Database["public"]["Enums"]["lot_type"]
          parent_lot_id?: string | null
          piece_count?: number | null
          plant_id?: string
          qr_payload?: string | null
          sku_id?: string | null
          status?: Database["public"]["Enums"]["lot_status"]
          thickness_mm?: number | null
          updated_at?: string
          weight_kg?: number
          width_mm?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "lot_coil_receipt_id_fkey"
            columns: ["coil_receipt_id"]
            isOneToOne: false
            referencedRelation: "coil_receipt"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lot_current_machine_same_plant"
            columns: ["current_machine_id", "plant_id"]
            isOneToOne: false
            referencedRelation: "machine"
            referencedColumns: ["id", "plant_id"]
          },
          {
            foreignKeyName: "lot_parent_lot_id_fkey"
            columns: ["parent_lot_id"]
            isOneToOne: false
            referencedRelation: "lot"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lot_parent_lot_id_fkey"
            columns: ["parent_lot_id"]
            isOneToOne: false
            referencedRelation: "v_lot_current"
            referencedColumns: ["lot_id"]
          },
          {
            foreignKeyName: "lot_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lot_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "lot_sku_id_fkey"
            columns: ["sku_id"]
            isOneToOne: false
            referencedRelation: "pipe_sku"
            referencedColumns: ["id"]
          },
        ]
      }
      machine: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          location: string | null
          name_en: string
          name_ur: string
          plant_id: string
          process_type: Database["public"]["Enums"]["process_type"]
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          location?: string | null
          name_en: string
          name_ur: string
          plant_id: string
          process_type: Database["public"]["Enums"]["process_type"]
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          location?: string | null
          name_en?: string
          name_ur?: string
          plant_id?: string
          process_type?: Database["public"]["Enums"]["process_type"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "machine_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "machine_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      pipe_sku: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          cut_length_m: number
          gauge_code: string | null
          id: string
          is_active: boolean
          is_current: boolean
          is_placeholder: boolean
          is_produced: boolean
          kg_per_m: number
          od_mm: number | null
          plant_id: string
          price: number | null
          shape: Database["public"]["Enums"]["pipe_shape"]
          side_a_mm: number | null
          side_b_mm: number | null
          size_label_inch: string | null
          size_label_mm: string | null
          strip_width_mm: number
          updated_at: string
          version: number
          wall_mm: number
        }
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          cut_length_m: number
          gauge_code?: string | null
          id?: string
          is_active?: boolean
          is_current?: boolean
          is_placeholder?: boolean
          is_produced?: boolean
          kg_per_m: number
          od_mm?: number | null
          plant_id: string
          price?: number | null
          shape: Database["public"]["Enums"]["pipe_shape"]
          side_a_mm?: number | null
          side_b_mm?: number | null
          size_label_inch?: string | null
          size_label_mm?: string | null
          strip_width_mm: number
          updated_at?: string
          version?: number
          wall_mm: number
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          cut_length_m?: number
          gauge_code?: string | null
          id?: string
          is_active?: boolean
          is_current?: boolean
          is_placeholder?: boolean
          is_produced?: boolean
          kg_per_m?: number
          od_mm?: number | null
          plant_id?: string
          price?: number | null
          shape?: Database["public"]["Enums"]["pipe_shape"]
          side_a_mm?: number | null
          side_b_mm?: number | null
          size_label_inch?: string | null
          size_label_mm?: string | null
          strip_width_mm?: number
          updated_at?: string
          version?: number
          wall_mm?: number
        }
        Relationships: [
          {
            foreignKeyName: "pipe_sku_gauge_code_fkey"
            columns: ["gauge_code"]
            isOneToOne: false
            referencedRelation: "wall_gauge"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "pipe_sku_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pipe_sku_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      plant: {
        Row: {
          address: string | null
          code: string
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          name: string
          timezone: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          code: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      process_setting: {
        Row: {
          balance_epsilon_kg: number
          created_at: string
          created_by: string | null
          edge_trim_mm: number
          notes: string | null
          process_type: Database["public"]["Enums"]["process_type"]
          updated_at: string
        }
        Insert: {
          balance_epsilon_kg?: number
          created_at?: string
          created_by?: string | null
          edge_trim_mm?: number
          notes?: string | null
          process_type: Database["public"]["Enums"]["process_type"]
          updated_at?: string
        }
        Update: {
          balance_epsilon_kg?: number
          created_at?: string
          created_by?: string | null
          edge_trim_mm?: number
          notes?: string | null
          process_type?: Database["public"]["Enums"]["process_type"]
          updated_at?: string
        }
        Relationships: []
      }
      production_output: {
        Row: {
          bundle_lot_id: string
          created_at: string
          created_by: string | null
          id: string
          job_card_id: string
          piece_count: number
          plant_id: string
          qc_status: Database["public"]["Enums"]["qc_status"]
          sku_id: string
          updated_at: string
          weight_kg: number
        }
        Insert: {
          bundle_lot_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          job_card_id: string
          piece_count: number
          plant_id: string
          qc_status?: Database["public"]["Enums"]["qc_status"]
          sku_id: string
          updated_at?: string
          weight_kg: number
        }
        Update: {
          bundle_lot_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          job_card_id?: string
          piece_count?: number
          plant_id?: string
          qc_status?: Database["public"]["Enums"]["qc_status"]
          sku_id?: string
          updated_at?: string
          weight_kg?: number
        }
        Relationships: [
          {
            foreignKeyName: "production_output_bundle_lot_id_fkey"
            columns: ["bundle_lot_id"]
            isOneToOne: true
            referencedRelation: "lot"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_output_bundle_lot_id_fkey"
            columns: ["bundle_lot_id"]
            isOneToOne: true
            referencedRelation: "v_lot_current"
            referencedColumns: ["lot_id"]
          },
          {
            foreignKeyName: "production_output_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "job_card"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_output_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_approval_queue"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "production_output_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_job_card_review"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "production_output_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_output_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "production_output_sku_id_fkey"
            columns: ["sku_id"]
            isOneToOne: false
            referencedRelation: "pipe_sku"
            referencedColumns: ["id"]
          },
        ]
      }
      quality_check: {
        Row: {
          check_type: string
          created_at: string
          created_by: string | null
          id: string
          job_card_id: string
          measured_value: number
          note: string | null
          passed: boolean
          plant_id: string
          spec_value: number
          tolerance_pct: number
          updated_at: string
        }
        Insert: {
          check_type: string
          created_at?: string
          created_by?: string | null
          id?: string
          job_card_id: string
          measured_value: number
          note?: string | null
          passed: boolean
          plant_id: string
          spec_value: number
          tolerance_pct: number
          updated_at?: string
        }
        Update: {
          check_type?: string
          created_at?: string
          created_by?: string | null
          id?: string
          job_card_id?: string
          measured_value?: number
          note?: string | null
          passed?: boolean
          plant_id?: string
          spec_value?: number
          tolerance_pct?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quality_check_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "job_card"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quality_check_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_approval_queue"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "quality_check_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_job_card_review"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "quality_check_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quality_check_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      scrap_entry: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          is_derived: boolean
          job_card_id: string
          note: string | null
          photo_path: string | null
          plant_id: string
          scrap_reason_id: string
          updated_at: string
          weight_kg: number
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          is_derived?: boolean
          job_card_id: string
          note?: string | null
          photo_path?: string | null
          plant_id: string
          scrap_reason_id: string
          updated_at?: string
          weight_kg: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          is_derived?: boolean
          job_card_id?: string
          note?: string | null
          photo_path?: string | null
          plant_id?: string
          scrap_reason_id?: string
          updated_at?: string
          weight_kg?: number
        }
        Relationships: [
          {
            foreignKeyName: "scrap_entry_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "job_card"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scrap_entry_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_approval_queue"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "scrap_entry_job_card_id_fkey"
            columns: ["job_card_id"]
            isOneToOne: false
            referencedRelation: "v_job_card_review"
            referencedColumns: ["job_card_id"]
          },
          {
            foreignKeyName: "scrap_entry_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scrap_entry_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "scrap_entry_scrap_reason_id_fkey"
            columns: ["scrap_reason_id"]
            isOneToOne: false
            referencedRelation: "scrap_reason"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scrap_entry_scrap_reason_id_fkey"
            columns: ["scrap_reason_id"]
            isOneToOne: false
            referencedRelation: "v_shift_scrap_by_reason"
            referencedColumns: ["scrap_reason_id"]
          },
        ]
      }
      scrap_reason: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          is_derived_only: boolean
          label_en: string
          label_ur: string
          plant_id: string
          process_type: Database["public"]["Enums"]["process_type"]
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          is_derived_only?: boolean
          label_en: string
          label_ur: string
          plant_id: string
          process_type: Database["public"]["Enums"]["process_type"]
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          is_derived_only?: boolean
          label_en?: string
          label_ur?: string
          plant_id?: string
          process_type?: Database["public"]["Enums"]["process_type"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "scrap_reason_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scrap_reason_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      shift: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          crosses_midnight: boolean | null
          end_time: string
          id: string
          is_active: boolean
          name_en: string
          name_ur: string
          plant_id: string
          start_time: string
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          crosses_midnight?: boolean | null
          end_time: string
          id?: string
          is_active?: boolean
          name_en: string
          name_ur: string
          plant_id: string
          start_time: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          crosses_midnight?: boolean | null
          end_time?: string
          id?: string
          is_active?: boolean
          name_en?: string
          name_ur?: string
          plant_id?: string
          start_time?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      steel_grade: {
        Row: {
          code: string
          created_at: string
          created_by: string | null
          density_override: number | null
          id: string
          is_active: boolean
          name: string
          plant_id: string
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          created_by?: string | null
          density_override?: number | null
          id?: string
          is_active?: boolean
          name: string
          plant_id: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          created_by?: string | null
          density_override?: number | null
          id?: string
          is_active?: boolean
          name?: string
          plant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "steel_grade_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "steel_grade_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      supplier: {
        Row: {
          address: string | null
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          name: string
          ntn: string | null
          phone: string | null
          plant_id: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name: string
          ntn?: string | null
          phone?: string | null
          plant_id: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name?: string
          ntn?: string | null
          phone?: string | null
          plant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "supplier_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      tolerance_rule: {
        Row: {
          action: Database["public"]["Enums"]["tolerance_action"]
          condition_key: string
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          max_pct: number
          min_pct: number
          note: string | null
          plant_id: string
          priority: number
          process_type: Database["public"]["Enums"]["process_type"]
          updated_at: string
        }
        Insert: {
          action: Database["public"]["Enums"]["tolerance_action"]
          condition_key?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          max_pct: number
          min_pct: number
          note?: string | null
          plant_id: string
          priority?: number
          process_type: Database["public"]["Enums"]["process_type"]
          updated_at?: string
        }
        Update: {
          action?: Database["public"]["Enums"]["tolerance_action"]
          condition_key?: string
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          max_pct?: number
          min_pct?: number
          note?: string | null
          plant_id?: string
          priority?: number
          process_type?: Database["public"]["Enums"]["process_type"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tolerance_rule_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tolerance_rule_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      wall_gauge: {
        Row: {
          code: string
          created_at: string
          is_active: boolean
          standard: string
          updated_at: string
          wall_mm: number
        }
        Insert: {
          code: string
          created_at?: string
          is_active?: boolean
          standard: string
          updated_at?: string
          wall_mm: number
        }
        Update: {
          code?: string
          created_at?: string
          is_active?: boolean
          standard?: string
          updated_at?: string
          wall_mm?: number
        }
        Relationships: []
      }
      worker: {
        Row: {
          auth_user_id: string | null
          badge_code: string | null
          code: string
          created_at: string
          created_by: string | null
          full_name: string
          id: string
          is_active: boolean
          machine_id: string | null
          pin_hash: string | null
          plant_id: string
          role: Database["public"]["Enums"]["user_role"]
          updated_at: string
        }
        Insert: {
          auth_user_id?: string | null
          badge_code?: string | null
          code: string
          created_at?: string
          created_by?: string | null
          full_name: string
          id?: string
          is_active?: boolean
          machine_id?: string | null
          pin_hash?: string | null
          plant_id: string
          role: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Update: {
          auth_user_id?: string | null
          badge_code?: string | null
          code?: string
          created_at?: string
          created_by?: string | null
          full_name?: string
          id?: string
          is_active?: boolean
          machine_id?: string | null
          pin_hash?: string | null
          plant_id?: string
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "worker_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "machine"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "worker_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "v_lot_current"
            referencedColumns: ["machine_id"]
          },
          {
            foreignKeyName: "worker_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "worker_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
    }
    Views: {
      v_approval_queue: {
        Row: {
          age: string | null
          approved_at: string | null
          approved_by: string | null
          approved_by_name: string | null
          condition_key: string | null
          created_at: string | null
          derived_figures: string[] | null
          ended_at: string | null
          escalated: boolean | null
          has_bands: boolean | null
          input_kg: number | null
          job_card_id: string | null
          loss_kg: number | null
          loss_pct: number | null
          machine_code: string | null
          machine_id: string | null
          machine_name_en: string | null
          machine_name_ur: string | null
          output_kg: number | null
          plant_id: string | null
          process_type: Database["public"]["Enums"]["process_type"] | null
          rejection_note: string | null
          scrap_kg: number | null
          severity: number | null
          shift_code: string | null
          shift_date: string | null
          shift_end_time: string | null
          shift_id: string | null
          shift_length: string | null
          shift_name_en: string | null
          shift_name_ur: string | null
          shift_start_time: string | null
          started_at: string | null
          status: Database["public"]["Enums"]["job_card_status"] | null
          submitted_at: string | null
          tolerance_verdict: string | null
          updated_at: string | null
          worker_code: string | null
          worker_id: string | null
          worker_name: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_card_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "machine"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "v_lot_current"
            referencedColumns: ["machine_id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "job_card_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shift"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
        ]
      }
      v_dashboard_attention: {
        Row: {
          detail: string | null
          kind: string | null
          magnitude: number | null
          plant_id: string | null
          ref_id: string | null
        }
        Relationships: []
      }
      v_dashboard_daily: {
        Row: {
          cards_approved: number | null
          input_kg: number | null
          output_kg: number | null
          pipe_kg: number | null
          plant_id: string | null
          shift_date: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      v_dashboard_summary: {
        Row: {
          lots_in_plant: number | null
          pending_approvals: number | null
          pipe_kg_today: number | null
          plant_id: string | null
          yield_today_pct: number | null
          yield_week_pct: number | null
        }
        Relationships: []
      }
      v_job_card_review: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          approved_by_name: string | null
          condition_key: string | null
          created_at: string | null
          derived_figures: string[] | null
          ended_at: string | null
          has_bands: boolean | null
          input_kg: number | null
          job_card_id: string | null
          loss_kg: number | null
          loss_pct: number | null
          machine_code: string | null
          machine_id: string | null
          machine_name_en: string | null
          machine_name_ur: string | null
          output_kg: number | null
          plant_id: string | null
          process_type: Database["public"]["Enums"]["process_type"] | null
          rejection_note: string | null
          scrap_kg: number | null
          severity: number | null
          shift_code: string | null
          shift_date: string | null
          shift_end_time: string | null
          shift_id: string | null
          shift_length: string | null
          shift_name_en: string | null
          shift_name_ur: string | null
          shift_start_time: string | null
          started_at: string | null
          status: Database["public"]["Enums"]["job_card_status"] | null
          submitted_at: string | null
          tolerance_verdict: string | null
          updated_at: string | null
          worker_code: string | null
          worker_id: string | null
          worker_name: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_card_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "machine"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "v_lot_current"
            referencedColumns: ["machine_id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "job_card_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shift"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "worker"
            referencedColumns: ["id"]
          },
        ]
      }
      v_lot_current: {
        Row: {
          created_at: string | null
          length_m: number | null
          location: string | null
          lot_code: string | null
          lot_id: string | null
          lot_type: Database["public"]["Enums"]["lot_type"] | null
          machine_code: string | null
          machine_id: string | null
          machine_name_en: string | null
          machine_name_ur: string | null
          parent_lot_id: string | null
          piece_count: number | null
          plant_id: string | null
          sku_id: string | null
          stage: Database["public"]["Enums"]["process_type"] | null
          status: Database["public"]["Enums"]["lot_status"] | null
          thickness_mm: number | null
          updated_at: string | null
          weight_kg: number | null
          width_mm: number | null
        }
        Relationships: [
          {
            foreignKeyName: "lot_parent_lot_id_fkey"
            columns: ["parent_lot_id"]
            isOneToOne: false
            referencedRelation: "lot"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lot_parent_lot_id_fkey"
            columns: ["parent_lot_id"]
            isOneToOne: false
            referencedRelation: "v_lot_current"
            referencedColumns: ["lot_id"]
          },
          {
            foreignKeyName: "lot_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lot_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "lot_sku_id_fkey"
            columns: ["sku_id"]
            isOneToOne: false
            referencedRelation: "pipe_sku"
            referencedColumns: ["id"]
          },
        ]
      }
      v_report_loss_by_reason: {
        Row: {
          entries: number | null
          is_derived: boolean | null
          label_en: string | null
          label_ur: string | null
          plant_id: string | null
          process_type: Database["public"]["Enums"]["process_type"] | null
          reason_code: string | null
          shift_date: string | null
          weight_kg: number | null
        }
        Relationships: [
          {
            foreignKeyName: "scrap_entry_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scrap_entry_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      v_report_movement: {
        Row: {
          cards: number | null
          entered_process_kg: number | null
          finished_kg: number | null
          loss_kg: number | null
          plant_id: string | null
          scrap_kg: number | null
          shift_date: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      v_report_stock: {
        Row: {
          location: string | null
          lot_type: Database["public"]["Enums"]["lot_type"] | null
          lots: number | null
          pieces: number | null
          plant_id: string | null
          stage: string | null
          weight_kg: number | null
        }
        Relationships: [
          {
            foreignKeyName: "lot_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lot_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      v_report_yield: {
        Row: {
          cards: number | null
          input_kg: number | null
          loss_kg: number | null
          machine_code: string | null
          machine_id: string | null
          output_kg: number | null
          plant_id: string | null
          process_type: Database["public"]["Enums"]["process_type"] | null
          scrap_kg: number | null
          shift_code: string | null
          shift_date: string | null
          yield_pct: number | null
        }
        Relationships: [
          {
            foreignKeyName: "job_card_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "machine"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "v_lot_current"
            referencedColumns: ["machine_id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
        ]
      }
      v_shift_scrap_by_reason: {
        Row: {
          is_derived: boolean | null
          plant_id: string | null
          reason_code: string | null
          reason_label_en: string | null
          reason_label_ur: string | null
          scrap_reason_id: string | null
          shift_date: string | null
          shift_id: string | null
          weight_kg: number | null
        }
        Relationships: [
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "job_card_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shift"
            referencedColumns: ["id"]
          },
        ]
      }
      v_shift_summary: {
        Row: {
          cards_approved: number | null
          cards_draft: number | null
          cards_pending: number | null
          cards_rejected: number | null
          cards_total: number | null
          input_kg: number | null
          loss_kg: number | null
          output_kg: number | null
          plant_id: string | null
          scrap_kg: number | null
          shift_code: string | null
          shift_date: string | null
          shift_id: string | null
          shift_name_en: string | null
          shift_name_ur: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "plant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_card_plant_id_fkey"
            columns: ["plant_id"]
            isOneToOne: false
            referencedRelation: "v_dashboard_summary"
            referencedColumns: ["plant_id"]
          },
          {
            foreignKeyName: "job_card_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shift"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      approve_job_card: { Args: { p_job_card_id: string }; Returns: undefined }
      job_card_derived_figures: {
        Args: { p_process: Database["public"]["Enums"]["process_type"] }
        Returns: string[]
      }
      lot_ancestry: {
        Args: { p_lot_id: string }
        Returns: {
          coil_receipt_id: string
          depth: number
          heat_no: string
          lot_code: string
          lot_id: string
          lot_type: Database["public"]["Enums"]["lot_type"]
          machine_code: string
          parent_lot_id: string
          piece_count: number
          process_type: Database["public"]["Enums"]["process_type"]
          produced_by_job_card_id: string
          status: Database["public"]["Enums"]["lot_status"]
          thickness_mm: number
          weight_kg: number
          width_mm: number
        }[]
      }
      lot_descendants: {
        Args: { p_lot_id: string }
        Returns: {
          coil_receipt_id: string
          depth: number
          heat_no: string
          lot_code: string
          lot_id: string
          lot_type: Database["public"]["Enums"]["lot_type"]
          machine_code: string
          parent_lot_id: string
          piece_count: number
          process_type: Database["public"]["Enums"]["process_type"]
          produced_by_job_card_id: string
          status: Database["public"]["Enums"]["lot_status"]
          thickness_mm: number
          weight_kg: number
          width_mm: number
        }[]
      }
      receive_coil: {
        Args: {
          p_actual_kg: number
          p_client_uuid: string
          p_declared_kg: number
          p_grade_id: string
          p_heat_no: string
          p_rust?: Database["public"]["Enums"]["rust_condition"]
          p_supplier_id: string
          p_thickness_mm?: number
          p_vehicle_no?: string
          p_width_mm?: number
        }
        Returns: string
      }
      reject_job_card: {
        Args: { p_job_card_id: string; p_note: string }
        Returns: undefined
      }
      reopen_job_card: {
        Args: { p_job_card_id: string; p_reason: string }
        Returns: undefined
      }
      submit_job_card: {
        Args: {
          p_client_uuid: string
          p_input_lot_id: string
          p_machine_id: string
          p_outputs: Json
          p_process_type: Database["public"]["Enums"]["process_type"]
          p_reason_code?: string
        }
        Returns: string
      }
      submit_pickling_card: {
        Args: {
          p_client_uuid: string
          p_input_lot_id: string
          p_machine_id: string
          p_output_kg: number
          p_reason_code?: string
        }
        Returns: string
      }
      version_pipe_sku: {
        Args: {
          p_cut_length_m?: number
          p_gauge_code?: string
          p_is_produced?: boolean
          p_od_mm?: number
          p_price?: number
          p_side_a_mm?: number
          p_side_b_mm?: number
          p_sku_id: string
          p_wall_mm?: number
        }
        Returns: string
      }
    }
    Enums: {
      job_card_status: "draft" | "pending_approval" | "approved" | "rejected"
      lot_status: "available" | "in_process" | "consumed" | "scrapped"
      lot_type: "coil" | "strip" | "bundle"
      pipe_shape: "round" | "square" | "rectangular"
      process_type:
        | "receipt"
        | "hr_cutter"
        | "pickling"
        | "rolling"
        | "slitting"
        | "pipe_mill"
      qc_status: "pending" | "pass" | "fail"
      rust_condition: "light" | "moderate" | "heavy"
      tolerance_action: "ok" | "reason_required" | "approval_required"
      user_role: "owner" | "office" | "supervisor" | "operator"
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
    Enums: {
      job_card_status: ["draft", "pending_approval", "approved", "rejected"],
      lot_status: ["available", "in_process", "consumed", "scrapped"],
      lot_type: ["coil", "strip", "bundle"],
      pipe_shape: ["round", "square", "rectangular"],
      process_type: [
        "receipt",
        "hr_cutter",
        "pickling",
        "rolling",
        "slitting",
        "pipe_mill",
      ],
      qc_status: ["pending", "pass", "fail"],
      rust_condition: ["light", "moderate", "heavy"],
      tolerance_action: ["ok", "reason_required", "approval_required"],
      user_role: ["owner", "office", "supervisor", "operator"],
    },
  },
} as const

