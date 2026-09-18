"use client";

import { motion } from "motion/react";

interface RevealProps {
  children: React.ReactNode;
  /** Retard d'entree, en secondes (stagger entre blocs voisins). */
  delay?: number;
  className?: string;
}

/**
 * Enveloppe cliente qui revele son contenu a l'entree en vue.
 * Les enfants restent rendus cote serveur : seul le wrapper est client.
 * Framer Motion neutralise l'animation sous prefers-reduced-motion.
 */
export const Reveal: React.FC<RevealProps> = ({
  children,
  delay = 0,
  className = "",
}) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.7, ease: "easeOut", delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
};
