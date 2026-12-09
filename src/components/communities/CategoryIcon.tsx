import React from 'react';
import {
  Cpu,
  Gamepad2,
  GraduationCap,
  Trophy,
  Music,
  Clapperboard,
  Atom,
  Briefcase,
  Palette,
  BookOpen,
  Newspaper,
  Compass,
  Building2,
  MessagesSquare,
  Code2,
  Sparkles,
} from 'lucide-react';

interface CategoryIconProps {
  name: string;
  className?: string;
}

export const CategoryIcon: React.FC<CategoryIconProps> = ({ name, className = 'w-4 h-4' }) => {
  switch (name) {
    case 'Cpu':
      return <Cpu className={className} />;
    case 'Gamepad2':
      return <Gamepad2 className={className} />;
    case 'GraduationCap':
      return <GraduationCap className={className} />;
    case 'Trophy':
      return <Trophy className={className} />;
    case 'Music':
      return <Music className={className} />;
    case 'Clapperboard':
      return <Clapperboard className={className} />;
    case 'Atom':
      return <Atom className={className} />;
    case 'Briefcase':
      return <Briefcase className={className} />;
    case 'Palette':
      return <Palette className={className} />;
    case 'BookOpen':
      return <BookOpen className={className} />;
    case 'Newspaper':
      return <Newspaper className={className} />;
    case 'Compass':
      return <Compass className={className} />;
    case 'Building2':
      return <Building2 className={className} />;
    case 'MessagesSquare':
      return <MessagesSquare className={className} />;
    case 'Code2':
      return <Code2 className={className} />;
    default:
      return <Sparkles className={className} />;
  }
};
