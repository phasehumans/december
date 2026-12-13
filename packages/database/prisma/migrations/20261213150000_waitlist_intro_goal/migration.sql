-- Super Crew page: when the intro was first seen, and the goal picked on its goal screen.
ALTER TABLE "FeatureWaitlist" ADD COLUMN IF NOT EXISTS "introSeenAt" TIMESTAMP(3);
ALTER TABLE "FeatureWaitlist" ADD COLUMN IF NOT EXISTS "goal" TEXT;
