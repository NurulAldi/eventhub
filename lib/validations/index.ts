import { z } from "zod";
import { EVENT_TIME_ZONES } from "@/lib/event-time";
import { isHttpUrl } from "@/lib/http-url";

/**
 * Format error Zod menjadi pesan ringkas dalam Bahasa Indonesia
 */
export function formatZodError(error: z.ZodError): string {
  if (!error.issues || error.issues.length === 0) return "Validasi input gagal.";
  return error.issues.map((issue) => issue.message).join(". ");
}

/**
 * Schema Autentikasi: Login
 */
export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email({ message: "Format email tidak valid." }),
  password: z
    .string()
    .min(1, { message: "Kata sandi wajib diisi." }),
});

export type LoginInput = z.infer<typeof loginSchema>;

/**
 * Schema Autentikasi: Registrasi
 */
export const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, { message: "Nama lengkap minimal 2 karakter." })
    .max(150, { message: "Nama lengkap maksimal 150 karakter." }),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email({ message: "Format email tidak valid." }),
  university: z
    .string()
    .trim()
    .min(2, { message: "Nama universitas/instansi wajib diisi." })
    .max(255, { message: "Nama universitas maksimal 255 karakter." }),
  password: z
    .string()
    .min(8, { message: "Kata sandi minimal 8 karakter." })
    .max(128, { message: "Kata sandi maksimal 128 karakter." }),
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const resendVerificationSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email({ message: "Format email tidak valid." }),
});

export const emailVerificationTokenSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/, { message: "Tautan verifikasi tidak valid." }),
});

/**
 * Schema Profil Pengguna: Update
 */
export const updateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, { message: "Nama lengkap minimal 2 karakter." })
    .max(150, { message: "Nama lengkap maksimal 150 karakter." })
    .optional(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email({ message: "Format email tidak valid." })
    .optional(),
  university: z
    .string()
    .trim()
    .max(255)
    .nullable()
    .optional(),
  avatarUrl: z
    .string()
    .trim()
    .nullable()
    .optional(),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/**
 * Schema Pembuatan Event
 */
const createEventBaseSchema = z.object({
  eventType: z.enum(["event", "information"]).default("event"),
  title: z
    .string()
    .trim()
    .min(3, { message: "Judul event minimal 3 karakter." })
    .max(255, { message: "Judul event maksimal 255 karakter." }),
  description: z
    .string()
    .trim()
    .min(10, { message: "Deskripsi event minimal 10 karakter." }),
  category: z
    .string()
    .trim()
    .min(1, { message: "Kategori event wajib diisi." }),
  date: z
    .string()
    .trim()
    .min(1, { message: "Tanggal event wajib diisi." }),
  timeZone: z.enum(EVENT_TIME_ZONES).default("Asia/Jakarta"),
  durationDays: z
    .number()
    .int()
    .min(1, { message: "Durasi event minimal 1 hari." })
    .default(1),
  time: z.string().trim().optional(),
  location: z
    .string()
    .trim()
    .min(1, { message: "Lokasi event wajib diisi." }),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  eventMode: z.enum(["offline", "online", "hybrid"]).default("offline"),
  image: z
    .string()
    .trim()
    .min(1, { message: "Poster event wajib diisi." }),
  price: z
    .number()
    .int({ message: "Harga event harus berupa bilangan bulat." })
    .min(0, { message: "Harga event harus berupa angka positif atau 0 (gratis)." })
    .max(2147483647, { message: "Harga event melebihi batas maksimal." })
    .default(0),
  organizer: z
    .string()
    .trim()
    .min(1, { message: "Penyelenggara event wajib diisi." }),
  quota: z
    .number()
    .int({ message: "Kuota event harus berupa bilangan bulat." })
    .min(0, { message: "Kuota event harus berupa angka lebih besar atau sama dengan 0." })
    .max(2147483647, { message: "Kuota event melebihi batas maksimal." })
    .default(100),
  organizerType: z.string().trim().optional(),
  institution: z.string().trim().optional(),
  organizerContact: z.string().trim().optional(),
  registrationDeadline: z.string().trim().optional(),
  registrationUrl: z
    .string()
    .trim()
    .optional()
    .refine((value) => !value || isHttpUrl(value), {
      message: "URL registrasi harus menggunakan HTTP atau HTTPS.",
    }),
  descriptionBlocks: z.array(z.any()).max(10, { message: "Maksimal 10 blok konten." }).optional().default([]),
  requirements: z.array(z.string()).optional().default([]),
  purpose: z.string().optional(),
  targetParticipants: z.string().optional(),
  speakers: z.string().optional(),
  facilities: z.array(z.string()).optional(),
  contactPic: z.string().trim().optional(),
});

export const createEventSchema = createEventBaseSchema.superRefine((data, ctx) => {
  if (data.eventType !== "information" && data.quota < 1) {
    ctx.addIssue({
      code: "custom",
      path: ["quota"],
      message: "Kuota event minimal 1 peserta.",
    });
  }
});

export type CreateEventInput = z.infer<typeof createEventSchema>;

/**
 * Schema Update Event
 *
 * Wajib mempertahankan sifat "hanya field yang dikirim". `createEventSchema.partial()`
 * pada zod 4 tetap menerapkan `.default()` milik field yang tidak dikirim, sehingga
 * permintaan seperti { status: "active" } akan berisi durationDays: 1, eventMode:
 * "offline", price: 0, quota: 100, requirements: [], descriptionBlocks: [], dan
 * menimpa data event asli dengan nilai default.
 */
const updateEventFields = {
  eventType: z.enum(["event", "information"]),
  title: createEventBaseSchema.shape.title,
  description: createEventBaseSchema.shape.description,
  category: createEventBaseSchema.shape.category,
  date: createEventBaseSchema.shape.date,
  timeZone: z.enum(EVENT_TIME_ZONES),
  durationDays: z.number().int().min(1, { message: "Durasi event minimal 1 hari." }),
  time: createEventBaseSchema.shape.time,
  location: createEventBaseSchema.shape.location,
  latitude: createEventBaseSchema.shape.latitude,
  longitude: createEventBaseSchema.shape.longitude,
  eventMode: z.enum(["offline", "online", "hybrid"]),
  image: createEventBaseSchema.shape.image,
  price: z
    .number()
    .int({ message: "Harga event harus berupa bilangan bulat." })
    .min(0, { message: "Harga event harus berupa angka positif atau 0 (gratis)." })
    .max(2147483647, { message: "Harga event melebihi batas maksimal." }),
  organizer: createEventBaseSchema.shape.organizer,
  quota: z
    .number()
    .int({ message: "Kuota event harus berupa bilangan bulat." })
    .min(0, { message: "Kuota event harus berupa angka lebih besar atau sama dengan 0." })
    .max(2147483647, { message: "Kuota event melebihi batas maksimal." }),
  organizerType: createEventBaseSchema.shape.organizerType,
  institution: createEventBaseSchema.shape.institution,
  organizerContact: createEventBaseSchema.shape.organizerContact,
  registrationDeadline: createEventBaseSchema.shape.registrationDeadline,
  registrationUrl: createEventBaseSchema.shape.registrationUrl,
  descriptionBlocks: z.array(z.any()).max(10, { message: "Maksimal 10 blok konten." }),
  requirements: z.array(z.string()),
  purpose: createEventBaseSchema.shape.purpose,
  targetParticipants: createEventBaseSchema.shape.targetParticipants,
  speakers: createEventBaseSchema.shape.speakers,
  facilities: createEventBaseSchema.shape.facilities,
  contactPic: createEventBaseSchema.shape.contactPic,
  status: z.enum(["pending_review", "needs_revision", "rejected", "active"]),
  rejectionReason: z.string(),
};

export const updateEventSchema = z.object(updateEventFields).partial().superRefine((data, ctx) => {
  if (data.quota !== undefined && data.eventType !== "information" && data.quota < 1) {
    ctx.addIssue({
      code: "custom",
      path: ["quota"],
      message: "Kuota event minimal 1 peserta.",
    });
  }
});

export type UpdateEventInput = z.infer<typeof updateEventSchema>;

/**
 * Schema Registrasi Tiket
 */
export const registerTicketSchema = z.object({
  action: z.literal("register", { message: "Action harus berupa 'register'." }),
});

/**
 * Schema Wishlist
 */
export const wishlistActionSchema = z.object({
  eventId: z.string().trim().min(1, { message: "Event ID wajib diisi." }),
  action: z.enum(["toggle", "add", "remove"]).optional().default("toggle"),
});

/**
 * Schema Preferensi Notifikasi
 */
export const notificationPreferencesSchema = z.object({
  reminderEvent: z.boolean().optional(),
  updateEvent: z.boolean().optional(),
  generalInfo: z.boolean().optional(),
  eventReminders: z.record(z.string(), z.string().nullable()).optional(),
});
