package com.familymap;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

/** Points waiting to be sent. Kept on disk, so they survive no signal and restarts. */
final class Queue extends SQLiteOpenHelper {
  private static final int MAX = 20000;

  Queue(Context c) { super(c, "queue.db", null, 1); }
  @Override public void onCreate(SQLiteDatabase db) {
    db.execSQL("CREATE TABLE q (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL)");
  }
  @Override public void onUpgrade(SQLiteDatabase db, int a, int b) {}

  void add(String json) {
    getWritableDatabase().execSQL("INSERT INTO q (body) VALUES (?)", new Object[] {json});
    getWritableDatabase().execSQL("DELETE FROM q WHERE id <= (SELECT MAX(id) FROM q) - " + MAX);
  }

  static final class Batch { String json; long lastId; int size; }

  /** Oldest points first; null when nothing is waiting. */
  Batch next() {
    StringBuilder out = new StringBuilder("[");
    Batch b = new Batch();
    try (Cursor c = getReadableDatabase().rawQuery("SELECT id, body FROM q ORDER BY id LIMIT 100", null)) {
      while (c.moveToNext()) {
        if (b.size++ > 0) out.append(',');
        b.lastId = c.getLong(0);
        out.append(c.getString(1));
      }
    }
    b.json = out.append(']').toString();
    return b.size == 0 ? null : b;
  }

  void remove(Batch b) { getWritableDatabase().execSQL("DELETE FROM q WHERE id <= " + b.lastId); }
  void clear() { getWritableDatabase().execSQL("DELETE FROM q"); }
}
