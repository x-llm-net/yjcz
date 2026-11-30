package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestDomesticModelTargetFilterSelectsEligibleFallback(t *testing.T) {
	for _, dialect := range []struct {
		database common.DatabaseType
		env      string
		driver   func(string) gorm.Dialector
	}{
		{database: common.DatabaseTypeSQLite, driver: func(string) gorm.Dialector { return sqlite.Open(filepath.Join(t.TempDir(), "route-test.db")) }},
		{database: common.DatabaseTypeMySQL, env: "TEST_ROUTE_MYSQL_DSN", driver: mysql.Open},
		{database: common.DatabaseTypePostgreSQL, env: "TEST_ROUTE_POSTGRES_DSN", driver: postgres.Open},
	} {
		t.Run(string(dialect.database), func(t *testing.T) {
			dsn := os.Getenv(dialect.env)
			if dialect.env != "" && dsn == "" {
				t.Skip(dialect.env + " is not configured")
			}
			db, err := gorm.Open(dialect.driver(dsn), &gorm.Config{})
			require.NoError(t, err)
			checkDomesticModelTargetFilter(t, db, dialect.database)
		})
	}
}

func checkDomesticModelTargetFilter(t *testing.T, db *gorm.DB, database common.DatabaseType) {
	t.Helper()
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = sqlDB.Close() })
	previousDB, previousCache := DB, common.MemoryCacheEnabled
	previousType := common.MainDatabaseType()
	channelSyncLock.Lock()
	previousChannels, previousGroups := channelsIDM, group2model2channels
	channelSyncLock.Unlock()
	DB = db
	common.SetMainDatabaseType(database)
	initCol()
	t.Cleanup(func() {
		DB, common.MemoryCacheEnabled = previousDB, previousCache
		common.SetMainDatabaseType(previousType)
		initCol()
		channelSyncLock.Lock()
		channelsIDM, group2model2channels = previousChannels, previousGroups
		channelSyncLock.Unlock()
	})
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}))
	var version string
	versionQuery := "SELECT version()"
	if database == common.DatabaseTypeSQLite {
		versionQuery = "SELECT sqlite_version()"
	}
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("Database version %s", version)

	const modelName = "deepseek-chat"
	const group = "domestic-route-filter-test"
	mapped := common.GetPointer(`{"deepseek-chat":"gpt-4o"}`)
	channels := []Channel{
		{Id: 61, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, ModelMapping: mapped, Group: group, Models: modelName, Priority: common.GetPointer(int64(100))},
		{Id: 62, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Group: group, Models: modelName, Priority: common.GetPointer(int64(80))},
	}
	require.NoError(t, db.Create(&channels).Error)
	abilities := []Ability{
		{Group: group, Model: modelName, ChannelId: 61, Enabled: true, Priority: channels[0].Priority},
		{Group: group, Model: modelName, ChannelId: 62, Enabled: true, Priority: channels[1].Priority},
	}
	require.NoError(t, db.Create(&abilities).Error)
	filter := []dto.ChannelFilter{{Kind: dto.FilterDomesticModelTarget}}

	for _, useCache := range []bool{false, true} {
		name := "database"
		if useCache {
			name = "cache"
		}
		t.Run(name, func(t *testing.T) {
			common.MemoryCacheEnabled = useCache
			if useCache {
				InitChannelCache()
			}
			for _, attempt := range []int{0, 1} {
				channel, err := GetRandomSatisfiedChannel(group, modelName, attempt, filter)
				require.NoError(t, err)
				require.NotNil(t, channel)
				assert.Equal(t, 62, channel.Id)
			}
			channel, err := GetRandomSatisfiedChannel(group, modelName, 0, nil)
			require.NoError(t, err)
			require.NotNil(t, channel)
			assert.Equal(t, 61, channel.Id)
		})
	}
	allowed, kind := ChannelSatisfiesFilters(&channels[0], modelName, filter)
	assert.False(t, allowed)
	assert.Equal(t, dto.FilterDomesticModelTarget, kind)
	require.NoError(t, sqlDB.Close())
	assert.Empty(t, filterAbilitiesByConstraints(abilities, modelName, filter))
	assert.Equal(t, abilities, filterAbilitiesByConstraints(abilities, modelName, nil))
}
