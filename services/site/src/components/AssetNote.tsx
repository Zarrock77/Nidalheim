import { SHOW_ASSET_NOTES } from "@/lib/site-config";

interface AssetNoteProps {
  /** Specification de l'asset attendu : ratio, resolution, cadrage. */
  children: string;
  className?: string;
}

/**
 * Note de production affichee a la place d'un visuel manquant.
 * Masquee en build de production : sans asset, seul le fond texture subsiste.
 */
export const AssetNote: React.FC<AssetNoteProps> = ({
  children,
  className = "",
}) => {
  if (!SHOW_ASSET_NOTES) return null;

  return (
    <p className={`mono-note m-0 text-[rgba(234,234,234,0.78)] ${className}`}>
      {children}
    </p>
  );
};
