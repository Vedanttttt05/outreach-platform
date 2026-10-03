-- AlterTable
ALTER TABLE "City" ADD COLUMN     "boundary" JSONB;

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "lat" DOUBLE PRECISION,
ADD COLUMN     "lng" DOUBLE PRECISION;
