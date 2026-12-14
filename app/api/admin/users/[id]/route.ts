import { NextRequest, NextResponse } from "next/server";
import { connection } from "next/server";
import { z } from "zod";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { getPool, queryOne } from "@/lib/db";
import { isUuid } from "@/lib/monetization/orders";
import { formatZodError } from "@/lib/validations";
import type { AdminUser } from "@/types";

const adminPatchUserSchema = z.object({
  isActive: z.boolean({ message: "Status aktif harus berupa boolean." }).optional(),
  name: z.string().trim().min(1, { message: "Nama pengguna tidak boleh kosong." }).max(150).optional(),
  university: z.string().trim().min(1, { message: "Nama universitas/instansi wajib diisi." }).max(255).optional(),
});

type RouteContext = {
  params: Promise<{ id: string }>;
};

interface UserRow {
  id: string;
  name: string;
  email: string;
  university: string | null;
  avatar_url: string | null;
  role: "user";
  is_active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  await connection();
  try {
    await requireAdmin();
    const { id } = await params;

    if (!id || !isUuid(id)) {
      return NextResponse.json({ error: "ID pengguna tidak valid." }, { status: 400 });
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });
    }

    const validation = adminPatchUserSchema.safeParse(rawBody);
    if (!validation.success) {
      return NextResponse.json(
        { error: formatZodError(validation.error) },
        { status: 400 }
      );
    }

    // Pastikan user ada dan role-nya 'user' (bukan admin)
    const existing = await queryOne<UserRow>(
      "SELECT id, name, email, university, avatar_url, role, is_active, created_at, updated_at FROM users WHERE id = $1 AND role = 'user'",
      [id]
    );

    if (!existing) {
      return NextResponse.json(
        { error: "Pengguna tidak ditemukan atau merupakan akun administrator yang tidak dapat diubah." },
        { status: 404 }
      );
    }

    const body = validation.data;
    const updates: string[] = [];
    const values: unknown[] = [];
    let paramIndex = 1;

    if (body.isActive !== undefined) {
      updates.push(`is_active = $${paramIndex++}`);
      values.push(body.isActive);
    }

    if (body.name !== undefined) {
      updates.push(`name = $${paramIndex++}`);
      values.push(body.name);
    }

    if (body.university !== undefined) {
      updates.push(`university = $${paramIndex++}`);
      values.push(body.university);
    }

    if (updates.length === 0) {
      return NextResponse.json({ error: "Tidak ada data perubahan yang dikirim." }, { status: 400 });
    }

    updates.push("updated_at = CURRENT_TIMESTAMP");
    values.push(id);

    const updatedRow = await queryOne<UserRow>(
      `UPDATE users
       SET ${updates.join(", ")}
       WHERE id = $${paramIndex} AND role = 'user'
       RETURNING id, name, email, university, avatar_url, role, is_active, created_at, updated_at`,
      values
    );

    if (!updatedRow) {
      return NextResponse.json({ error: "Gagal memperbarui data pengguna." }, { status: 500 });
    }

    const eventCountRow = await queryOne<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM events WHERE created_by = $1",
      [id]
    );

    const user: AdminUser = {
      id: updatedRow.id,
      name: updatedRow.name,
      email: updatedRow.email,
      university: updatedRow.university || null,
      avatarUrl: updatedRow.avatar_url || null,
      role: "user",
      isActive: Boolean(updatedRow.is_active),
      createdAt: typeof updatedRow.created_at === "string" ? updatedRow.created_at : updatedRow.created_at.toISOString(),
      updatedAt: typeof updatedRow.updated_at === "string" ? updatedRow.updated_at : updatedRow.updated_at?.toISOString(),
      createdEventsCount: Number(eventCountRow?.count || 0),
    };

    return NextResponse.json(user, { status: 200 });
  } catch (error) {
    console.error("[API_ADMIN_PATCH_USER_ERROR]:", error);
    const authError = authErrorResponse(error);
    if (authError) {
      return NextResponse.json({ error: authError.error }, { status: authError.status });
    }
    return NextResponse.json({ error: "Gagal memperbarui status/data pengguna." }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  await connection();
  try {
    await requireAdmin();
    const { id } = await params;

    if (!id || !isUuid(id)) {
      return NextResponse.json({ error: "ID pengguna tidak valid." }, { status: 400 });
    }

    // Pastikan user adalah akun regular (bukan admin)
    const existing = await queryOne<{ id: string; role: string }>(
      "SELECT id, role FROM users WHERE id = $1",
      [id]
    );

    if (!existing) {
      return NextResponse.json({ error: "Pengguna tidak ditemukan." }, { status: 404 });
    }

    if (existing.role === "admin") {
      return NextResponse.json(
        { error: "Akun administrator dilindungi dan tidak dapat dihapus." },
        { status: 403 }
      );
    }

    const client = await getPool().connect();
    let deleted: { id: string } | undefined;
    try {
      await client.query("BEGIN");
      // Kunci baris user terlebih dahulu agar tidak race dengan pendaftaran event baru
      const locked = (
        await client.query<{ id: string }>(
          "SELECT id FROM users WHERE id = $1 AND role = 'user' FOR UPDATE",
          [id]
        )
      ).rows[0];
      if (!locked) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Pengguna tidak ditemukan." }, { status: 404 });
      }

      // Putuskan relasi created_by pada event agar foreign key tidak menyebabkan error
      await client.query("UPDATE events SET created_by = NULL WHERE created_by = $1", [id]);

      // Kurangi registered_count pada event yang diikuti user sebelum CASCADE menghapus event_registrations
      await client.query(
        `UPDATE events e
         SET registered_count = GREATEST(0, e.registered_count - reg.cnt),
             updated_at = CURRENT_TIMESTAMP
         FROM (
           SELECT event_id, COUNT(*)::int AS cnt
           FROM event_registrations
           WHERE user_id = $1
           GROUP BY event_id
         ) reg
         WHERE e.id = reg.event_id`,
        [id]
      );

      // Hapus akun user
      deleted = (
        await client.query<{ id: string }>(
          "DELETE FROM users WHERE id = $1 AND role = 'user' RETURNING id",
          [id]
        )
      ).rows[0];
      await client.query("COMMIT");
    } catch (txError) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw txError;
    } finally {
      client.release();
    }

    if (!deleted) {
      return NextResponse.json({ error: "Gagal menghapus pengguna dari database." }, { status: 500 });
    }

    return NextResponse.json({ success: true, id }, { status: 200 });
  } catch (error) {
    console.error("[API_ADMIN_DELETE_USER_ERROR]:", error);
    const authError = authErrorResponse(error);
    if (authError) {
      return NextResponse.json({ error: authError.error }, { status: authError.status });
    }
    if ((error as { code?: string })?.code === "23503") {
      return NextResponse.json(
        { error: "Pengguna tidak dapat dihapus karena masih memiliki riwayat transaksi atau akses posting." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Gagal menghapus pengguna." }, { status: 500 });
  }
}

