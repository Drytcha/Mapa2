-- Migracja D1: dodanie kolumny `settings_json` do `staff_users`
-- Przechowuje zsynchronizowane ustawienia użytkownika (ulubione autobusy, linie, przystanki, widoczność, motyw)
ALTER TABLE staff_users ADD COLUMN settings_json TEXT;
