"use client";
import { MotionConfig, motion } from "motion/react";

/** Re-mounts on every navigation, so each page springs in. MotionConfig honours the OS reduced-motion
 *  setting (transforms off, fades kept) while server and client render identical markup. */
export default function Template({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 130, damping: 20 }}>
        {children}
      </motion.div>
    </MotionConfig>
  );
}
