import { FC } from 'react'
import { TitanTopbarProps } from '@titanui/types'

const TitanTopbar: FC<TitanTopbarProps> = ({ children, style = {}, className }) => {
  return (
    <div className={className ? `titan-topbar ${className}` : 'titan-topbar'} style={style}>
      {children}
    </div>
  )
}

export default TitanTopbar
