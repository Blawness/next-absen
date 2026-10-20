-- AlterTable
ALTER TABLE `users` MODIFY `role` ENUM('superadmin', 'admin', 'manager', 'driver', 'user') NOT NULL DEFAULT 'user';
