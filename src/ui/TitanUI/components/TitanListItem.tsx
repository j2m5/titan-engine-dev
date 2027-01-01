import { FC } from 'react'
import { TitanListItemProps } from '@titanui/types'

const TitanListItem: FC<TitanListItemProps> = (props) => {
  const { children, icon, style, className } = props
  const classes = className ? 'titan-list-item ' + className : 'titan-list-item'
  if (props.as === 'button') {
    return (
      <button type="button" className={classes} style={style} aria-pressed={props.pressed} onClick={props.onClick}>
        {icon}{children}
      </button>
    )
  }

  return (
    <div className={classes} style={style} onClick={props.onClick}>
      {icon}{children}
    </div>
  )
}

export default TitanListItem
