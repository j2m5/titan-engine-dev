import { observer } from 'mobx-react-lite'
import TitanFlex from '@titanui/components/TitanFlex'
import TitanLabel from '@titanui/components/TitanLabel'
import TitanProgress from '@titanui/components/TitanProgress'
import { engineStore } from '@/ui/mobx/EngineStore'

/** Только имя файла: полный URL бакета длинный и ничего не говорит пользователю */
const fileName = (url: string): string => url.split('/').pop() ?? url

const LoadingScreen = observer(() => {
  const percent = engineStore.loadingPercentage
  return (
    <div className="loading-screen">
      <div className="loading-screen-data">
        <TitanFlex align="center" justify="between" style={{ gap: 12, marginBottom: 10 }}>
          <TitanLabel>Loading</TitanLabel>
          <span className="file">{fileName(engineStore.appLoadingAsset)}</span>
          <TitanLabel>{percent}%</TitanLabel>
        </TitanFlex>
        <TitanProgress value={percent} ariaLabel="Loading scenario" />
      </div>
    </div>
  )
})

export default LoadingScreen
